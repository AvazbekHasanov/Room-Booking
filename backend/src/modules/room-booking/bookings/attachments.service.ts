import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { createReadStream, existsSync } from 'fs';
import { mkdir, unlink, writeFile } from 'fs/promises';
import { isAbsolute, join, resolve, sep, extname, basename } from 'path';
import { Response } from 'express';
import { ITask } from 'pg-promise';

const MAX_BYTES = 10 * 1024 * 1024;

const ALLOWED_TYPES: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.txt': 'text/plain',
  '.doc': 'application/msword',
  '.docx':
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.odt': 'application/vnd.oasis.opendocument.text',
};

export interface UploadedAttachment {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

@Injectable()
export class AttachmentsService {
  private readonly root: string;

  constructor(private readonly config: ConfigService) {
    this.root = this.resolveRoot();
  }

  async save(file: UploadedAttachment, userId: number, conn: ITask<any>) {
    const stored = await this.write(file);
    try {
      const row = await conn.one<{ id: string }>(
        `
          INSERT INTO attachments (
            created_at, created_by, state, name, original_name, path_file, content_type, size
          ) VALUES (now(), $1, 1, $2, $3, $4, $5, $6)
          RETURNING id
        `,
        [
          userId,
          stored.name,
          stored.originalName,
          stored.relativePath,
          stored.contentType,
          stored.size,
        ],
      );
      return { id: row.id, absolutePath: stored.absolutePath };
    } catch (error) {
      await unlink(stored.absolutePath).catch(() => undefined);
      throw error;
    }
  }

  async discard(absolutePath: string | null | undefined) {
    if (!absolutePath) return;
    await unlink(absolutePath).catch(() => undefined);
  }

  stream(
    file: { pathFile: string; originalName: string | null; contentType: string | null },
    res: Response,
  ) {
    const absolute = this.resolveStoredPath(file.pathFile);
    if (!existsSync(absolute)) {
      throw new NotFoundException('Attachment file is missing');
    }
    const filename = (file.originalName || 'attachment').replace(/["\r\n]/g, '');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', file.contentType || 'application/octet-stream');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    );
    createReadStream(absolute).pipe(res);
  }

  private async write(file: UploadedAttachment) {
    if (!file?.buffer?.length) {
      throw new BadRequestException('Attachment is empty');
    }
    if (file.size > MAX_BYTES || file.buffer.length > MAX_BYTES) {
      throw new BadRequestException('Attachment exceeds the 10 MB limit');
    }
    const extension = extname(file.originalname || '').toLowerCase();
    const contentType = ALLOWED_TYPES[extension];
    if (!contentType) {
      throw new BadRequestException(
        'Attachment type is not allowed. Use PDF, image, text, or document files',
      );
    }
    const originalName = basename(file.originalname || 'file')
      .replace(/[^\w.\- ()]/g, '_')
      .slice(0, 180);
    const name = `${randomUUID()}${extension}`;
    const directory = join(this.root, 'bookings');
    await mkdir(directory, { recursive: true });
    const absolutePath = join(directory, name);
    await writeFile(absolutePath, file.buffer);
    return {
      name,
      originalName: originalName || name,
      relativePath: `bookings/${name}`,
      contentType,
      size: file.buffer.length,
      absolutePath,
    };
  }

  private resolveStoredPath(relativePath: string) {
    if (!relativePath || relativePath.includes('..') || isAbsolute(relativePath)) {
      throw new BadRequestException('Invalid attachment path');
    }
    const absolute = resolve(this.root, relativePath);
    const root = resolve(this.root);
    if (absolute !== root && !absolute.startsWith(root + sep)) {
      throw new BadRequestException('Invalid attachment path');
    }
    return absolute;
  }

  private resolveRoot() {
    const configured = this.config.get<string>('UPLOAD_ROOT')?.trim();
    const root = configured
      ? isAbsolute(configured)
        ? configured
        : resolve(process.cwd(), configured)
      : resolve(process.cwd(), 'uploads');
    const blocked = [
      resolve(process.cwd(), 'src', 'public'),
      resolve(process.cwd(), 'dist', 'public'),
    ];
    if (blocked.some((dir) => root === dir || root.startsWith(dir + sep))) {
      throw new Error('UPLOAD_ROOT must be outside the public directory');
    }
    return root;
  }
}
