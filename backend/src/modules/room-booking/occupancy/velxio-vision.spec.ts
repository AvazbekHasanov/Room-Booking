import { FrameObjects, FrameOccupancy } from './velxio-vision';

describe('Velxio frame tracking', () => {
  it('waits before calling an empty room vacant, then repeats on the observation interval', () => {
    const tracker = new FrameOccupancy(10, 30, 2);
    expect(tracker.update(false, 0)).toBeNull();
    expect(tracker.update(false, 1)).toBeNull();
    expect(tracker.update(false, 3)).toBe('PERSON_LEFT');
    expect(tracker.update(false, 20)).toBeNull();
    expect(tracker.update(false, 33)).toBe('PERSON_LEFT');
  });

  it('confirms a person immediately and does not clear them during a short gap', () => {
    const tracker = new FrameOccupancy(10, 30, 2);
    expect(tracker.update(true, 0)).toBe('PERSON_DETECTED');
    expect(tracker.update(true, 10)).toBeNull();
    expect(tracker.update(false, 40)).toBeNull();
    expect(tracker.update(true, 45)).toBe('PERSON_DETECTED');
    expect(tracker.update(false, 50)).toBeNull();
    expect(tracker.update(false, 61)).toBe('PERSON_LEFT');
  });

  it('records a new item once, repeats it on the interval, and marks it gone after the grace period', () => {
    const tracker = new FrameObjects(10, 30);
    const cup = { label: 'cup', confidence: 0.8, category: 'ITEM' as const };
    expect(tracker.update([cup], 0).map((item) => item.sightingType)).toEqual(['SEEN']);
    expect(tracker.update([cup], 10)).toEqual([]);
    expect(tracker.update([{ ...cup, confidence: 0.9 }], 30)[0]).toMatchObject({
      sightingType: 'STILL_PRESENT',
      confidence: 0.9,
    });
    expect(tracker.update([], 35)).toEqual([]);
    expect(tracker.update([], 46)[0]).toMatchObject({ label: 'cup', sightingType: 'GONE' });
  });

  it('does not repeat a fixture on every observation', () => {
    const tracker = new FrameObjects(10, 30);
    const chair = { label: 'chair', confidence: 0.7, category: 'FIXTURE' as const };
    expect(tracker.update([chair], 0)[0].sightingType).toBe('SEEN');
    expect(tracker.update([chair], 40)).toEqual([]);
  });
});
