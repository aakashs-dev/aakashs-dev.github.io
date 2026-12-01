import { TestBed } from '@angular/core/testing';
import { Footer } from './footer';

describe('Footer', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [Footer],
    }).compileComponents();
  });

  // The notice states what telemetry-worker/src/index.ts stores and for how long (KV_TTL_SECONDS),
  // and the Global Privacy Control opt-out in TelemetryService.init; change them together.
  it('tells visitors what is counted, for how long, and how to opt out', async () => {
    const fixture = TestBed.createComponent(Footer);
    await fixture.whenStable();
    const note = (fixture.nativeElement as HTMLElement).querySelector('.privacy-note')?.textContent ?? '';

    expect(note).toContain('without cookies');
    expect(note).toContain('approximate location and network');
    expect(note).toContain('kept for 90 days');
    expect(note).toContain('Global Privacy Control');
  });
});
