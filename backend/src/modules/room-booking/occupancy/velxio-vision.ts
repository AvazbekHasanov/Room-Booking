import { ChildProcessWithoutNullStreams, spawn } from 'child_process';
import { createInterface } from 'readline';
import { join } from 'path';

export type VisionDetection = {
  label: string;
  confidence: number;
  category: 'PERSON' | 'ITEM' | 'FIXTURE';
};

type TrackerChange = {
  label: string;
  confidence: number;
  sightingType: 'SEEN' | 'STILL_PRESENT' | 'GONE';
  category: 'ITEM' | 'FIXTURE';
};

/**
 * Same confirmation rules as the Mac camera agent.
 * One missed frame does not mark the room vacant.
 */
export class FrameOccupancy {
  private state: 'occupied' | 'vacant' | null = null;
  private absentSince: number | null = null;
  private lastSentAt: number | null = null;

  constructor(
    private readonly absenceGraceSeconds: number,
    private readonly observationIntervalSeconds: number,
    private readonly detectionIntervalSeconds: number,
  ) {}

  update(personPresent: boolean, now: number) {
    if (personPresent) {
      this.absentSince = null;
      if (this.state !== 'occupied') {
        this.state = 'occupied';
        this.lastSentAt = now;
        return 'PERSON_DETECTED' as const;
      }
      if (this.lastSentAt != null && now - this.lastSentAt >= this.observationIntervalSeconds) {
        this.lastSentAt = now;
        return 'PERSON_DETECTED' as const;
      }
      return null;
    }

    if (this.state === 'occupied') {
      if (this.absentSince == null) {
        this.absentSince = now;
        return null;
      }
      if (now - this.absentSince >= this.absenceGraceSeconds) {
        this.state = 'vacant';
        this.absentSince = null;
        this.lastSentAt = now;
        return 'PERSON_LEFT' as const;
      }
      return null;
    }

    if (this.state == null) {
      if (this.absentSince == null) {
        this.absentSince = now;
        return null;
      }
      if (now - this.absentSince >= this.detectionIntervalSeconds) {
        this.state = 'vacant';
        this.absentSince = null;
        this.lastSentAt = now;
        return 'PERSON_LEFT' as const;
      }
      return null;
    }

    if (this.lastSentAt != null && now - this.lastSentAt >= this.observationIntervalSeconds) {
      this.lastSentAt = now;
      return 'PERSON_LEFT' as const;
    }
    return null;
  }
}

/** Same object cadence as the Mac camera: items repeat, fixtures do not, absence waits out the grace period. */
export class FrameObjects {
  private visible = new Map<string, { lastSent: number; confidence: number; category: 'ITEM' | 'FIXTURE' }>();
  private absentSince = new Map<string, number>();

  constructor(
    private readonly absenceGraceSeconds: number,
    private readonly observationIntervalSeconds: number,
  ) {}

  update(detections: VisionDetection[], now: number): TrackerChange[] {
    const current = new Map<string, VisionDetection>();
    for (const detection of detections) {
      if (detection.label === 'person' || detection.category === 'PERSON') continue;
      const category = detection.category === 'ITEM' ? 'ITEM' : 'FIXTURE';
      const previous = current.get(detection.label);
      if (!previous || detection.confidence > previous.confidence) {
        current.set(detection.label, { ...detection, category });
      }
    }
    const changes: TrackerChange[] = [];
    for (const [label, detection] of current) {
      this.absentSince.delete(label);
      const category = detection.category === 'ITEM' ? 'ITEM' : 'FIXTURE';
      const known = this.visible.get(label);
      if (!known) {
        this.visible.set(label, { lastSent: now, confidence: detection.confidence, category });
        changes.push(this.change(label, detection.confidence, 'SEEN', category));
        continue;
      }
      known.confidence = Math.max(known.confidence, detection.confidence);
      known.category = category;
      if (category === 'ITEM' && now - known.lastSent >= this.observationIntervalSeconds) {
        known.lastSent = now;
        changes.push(this.change(label, detection.confidence, 'STILL_PRESENT', category));
      }
    }
    for (const [label, known] of this.visible) {
      if (current.has(label)) continue;
      const missingSince = this.absentSince.get(label);
      if (missingSince == null) {
        this.absentSince.set(label, now);
        continue;
      }
      if (now - missingSince < this.absenceGraceSeconds) continue;
      changes.push(this.change(label, known.confidence, 'GONE', known.category));
      this.visible.delete(label);
      this.absentSince.delete(label);
    }
    return changes;
  }

  private change(
    label: string,
    confidence: number,
    sightingType: TrackerChange['sightingType'],
    category: TrackerChange['category'],
  ): TrackerChange {
    return {
      label,
      confidence: Math.round(confidence * 10000) / 10000,
      sightingType,
      category,
    };
  }
}

export class VelxioVision {
  private child: ChildProcessWithoutNullStreams | null = null;
  private lines: string[] = [];
  private waiting: ((line: string) => void) | null = null;
  private chain: Promise<void> = Promise.resolve();

  constructor(private readonly root: string) {}

  detect(imagePath: string, threshold: number, modelName: string) {
    const run = this.chain.then(() => this.detectOne(imagePath, threshold, modelName));
    this.chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  stop() {
    const child = this.child;
    this.child = null;
    child?.kill();
  }

  private async detectOne(imagePath: string, threshold: number, modelName: string) {
    await this.ensure(modelName);
    this.child?.stdin.write(JSON.stringify({ path: imagePath, threshold }) + '\n');
    const line = await this.nextLine(60_000);
    const payload = JSON.parse(line) as {
      detections?: VisionDetection[];
      markedPath?: string;
      error?: string;
    };
    if (payload.error) throw new Error(payload.error);
    return { detections: payload.detections ?? [], markedPath: payload.markedPath ?? null };
  }

  private async ensure(modelName: string) {
    if (this.child && !this.child.killed) return;
    const python = join(this.root, '.venv', 'bin', 'python');
    const script = join(this.root, 'infer_frame.py');
    const child = spawn(python, ['-u', script, modelName], {
      cwd: this.root,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, PYTHONUNBUFFERED: '1' },
    });
    this.child = child;
    this.lines = [];
    createInterface({ input: child.stdout }).on('line', (line) => this.pushLine(line));
    child.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8').trim();
      if (text) console.log(text.split('\n').map((line) => `velxio-yolo: ${line}`).join('\n'));
    });
    child.on('exit', () => {
      if (this.child === child) this.child = null;
      if (this.waiting) {
        const resolve = this.waiting;
        this.waiting = null;
        resolve('{"error":"YOLO stopped"}');
      }
    });
    const readyLine = await this.nextLine(90_000);
    const ready = JSON.parse(readyLine) as { ready?: boolean; error?: string };
    if (!ready.ready) throw new Error(ready.error || 'YOLO did not start');
  }

  private pushLine(line: string) {
    const text = line.trim();
    if (!text.startsWith('{')) {
      if (text) console.log(`velxio-yolo: ${text}`);
      return;
    }
    if (this.waiting) {
      const resolve = this.waiting;
      this.waiting = null;
      resolve(text);
      return;
    }
    this.lines.push(text);
  }

  private nextLine(timeoutMs: number) {
    const queued = this.lines.shift();
    if (queued) return Promise.resolve(queued);
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting = null;
        this.stop();
        reject(new Error('YOLO timed out'));
      }, timeoutMs);
      this.waiting = (line) => {
        clearTimeout(timer);
        resolve(line);
      };
    });
  }
}
