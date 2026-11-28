/**
 * What an alert does past its toast: two short tones, and a notice from the
 * system when the page is out of sight. Loaded the first time an alert fires,
 * out of the page's first load.
 */

let audio: AudioContext | null = null;

/** Two short tones, a rising pair. */
function chime(): void {
  try {
    audio ??= new AudioContext();
    const ctx = audio;
    for (const [at, freq] of [[0, 880], [0.18, 1175]] as const) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, ctx.currentTime + at);
      gain.gain.exponentialRampToValueAtTime(0.15, ctx.currentTime + at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + at + 0.16);
      osc.connect(gain).connect(ctx.destination);
      osc.start(ctx.currentTime + at);
      osc.stop(ctx.currentTime + at + 0.17);
    }
  } catch {
    // No sound where the browser has none to give.
  }
}

export function ring(id: number, title: string, body: string, open: () => void): void {
  chime();
  if (typeof Notification !== 'undefined' && Notification.permission === 'granted' && document.hidden) {
    try {
      const n = new Notification(title, { body, tag: `tradoor-alert-${id}` });
      n.onclick = () => {
        window.focus();
        open();
        n.close();
      };
    } catch {
      // Some browsers allow notifications only from a service worker.
    }
  }
}
