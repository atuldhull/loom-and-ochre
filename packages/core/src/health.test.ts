// core/ sets `types: []`, so Vitest's globals are not ambient here — and that is deliberate.
// Import what we use (canon §3: core/ is framework-free and declares its own dependencies).
import { describe, expect, it } from 'vitest';

import { healthReport } from './health';

describe('healthReport', () => {
  it('given a valid input, when a report is built, then it is ok and carries the exact instant', () => {
    const checkedAt = new Date('2026-07-13T09:30:00.000Z');

    const report = healthReport({ service: 'storefront', buildSha: 'abc123', checkedAt });

    expect(report.status).toBe('ok');
    expect(report.service).toBe('storefront');
    expect(report.buildSha).toBe('abc123');
    expect(report.checkedAt).toBe(checkedAt.toISOString());
  });

  it('given a padded service, when a report is built, then the trimmed name is carried', () => {
    const report = healthReport({
      service: '  storefront  ',
      buildSha: '  abc123  ',
      checkedAt: new Date('2026-07-13T09:30:00.000Z'),
    });

    expect(report.service).toBe('storefront');
    expect(report.buildSha).toBe('abc123');
  });

  it('given a blank buildSha, when a report is built, then the buildSha is "unknown"', () => {
    const report = healthReport({
      service: 'storefront',
      buildSha: '   ',
      checkedAt: new Date('2026-07-13T09:30:00.000Z'),
    });

    expect(report.buildSha).toBe('unknown');
  });

  it('given an empty buildSha, when a report is built, then the buildSha is "unknown"', () => {
    const report = healthReport({
      service: 'storefront',
      buildSha: '',
      checkedAt: new Date('2026-07-13T09:30:00.000Z'),
    });

    expect(report.buildSha).toBe('unknown');
  });

  it('given a whitespace-only service, when a report is built, then it throws', () => {
    expect(() =>
      healthReport({
        service: '   ',
        buildSha: 'abc123',
        checkedAt: new Date('2026-07-13T09:30:00.000Z'),
      }),
    ).toThrow(/service/);
  });

  it('given an empty service, when a report is built, then it throws', () => {
    expect(() =>
      healthReport({
        service: '',
        buildSha: 'abc123',
        checkedAt: new Date('2026-07-13T09:30:00.000Z'),
      }),
    ).toThrow(/service/);
  });

  it('given an invalid Date, when a report is built, then it throws', () => {
    expect(() =>
      healthReport({ service: 'storefront', buildSha: 'abc123', checkedAt: new Date(NaN) }),
    ).toThrow(/checkedAt/);
  });
});
