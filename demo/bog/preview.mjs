import { createBogSound, createCue, isActive, stages } from './cue.mjs';

const panel = document.querySelector('#cue');
const stage = document.querySelector('#stage');
const buttons = Object.fromEntries(Array.from(panel.querySelectorAll('[data-action]'), button => [button.dataset.action, button]));
const sound = createBogSound();
const cue = createCue({
  sound,
  render(state) {
    panel.dataset.state = state;
    if (stage.textContent !== stages[state]) stage.textContent = stages[state];
    buttons.start.disabled = isActive(state);
    buttons.advance.disabled = state !== 'reading';
    for (const action of ['finish', 'fail', 'cancel']) buttons[action].disabled = !isActive(state);
  },
});

buttons.start.onclick = cue.start;
buttons.advance.onclick = cue.advance;
buttons.finish.onclick = cue.complete;
buttons.fail.onclick = cue.fail;
buttons.cancel.onclick = cue.cancel;

const ambience = document.querySelector('#ambience');
const soundStatus = document.querySelector('#sound-status');
ambience.onchange = async () => {
  soundStatus.textContent = '';
  if (!ambience.checked) { cue.enable(false); return; }
  try {
    await sound.unlock();
    cue.enable(ambience.checked);
  } catch {
    ambience.checked = false;
    cue.enable(false);
    soundStatus.textContent = 'Audio unavailable. The visual cue still works.';
  }
};

const clip = document.querySelector('#clip');
const caption = document.querySelector('#caption');
const voice = document.querySelector('#voice');
const voiceStatus = document.querySelector('#voice-status');
const captions = {
  prompt: 'Compost this repo. Grow something we can breakfast on in the morning.',
  reply: 'The bog remembers.',
};
for (const event of ['play', 'pause', 'ended', 'emptied', 'error']) {
  voice.addEventListener(event, () => cue.speak(!voice.paused && !voice.ended && !voice.error));
}
voice.addEventListener('error', () => {
  voiceStatus.textContent = 'Clip unavailable. Run scripts/New-BogAuditions.ps1 and refresh.';
});
function selectClip() {
  voice.pause();
  cue.speak(false);
  voiceStatus.textContent = '';
  caption.textContent = captions[clip.value.split('-')[1]];
  voice.src = `audio/${clip.value}.wav`;
}
clip.onchange = selectClip;
selectClip();

window.addEventListener('pagehide', () => {
  cue.cancel();
  cue.enable(false);
  ambience.checked = false;
  voice.pause();
});
