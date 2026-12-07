// The sound switch: the speaker chip or the M key. The choice is stored by src/audio.js.
import { isMuted, setMuted } from '../audio.js';

export function createMute(chip) {
  const show = () => {
    chip?.setAttribute('aria-pressed', String(isMuted()));
    if (chip) chip.title = isMuted() ? 'Sound off (M)' : 'Sound on (M)';
  };
  const toggle = () => {
    setMuted(!isMuted());
    show();
  };
  chip?.addEventListener('click', toggle);
  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    if (e.target instanceof HTMLElement && e.target.matches('input, textarea, select')) return;
    if (e.key === 'm' || e.key === 'M') toggle();
  });
  show();
}
