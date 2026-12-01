/** The About and help dialog: the band, what this is and the keyboard shortcuts. */
import { APP_NAME, APP_TAGLINE, BAND, MAX_DANCERS } from '../../config';
import { createModal } from '../components/modal';
import type { DialogHandle, UiContext } from '../context';
import { externalLink, h, icon, logo } from '../dom';
import { isApplePlatform, shortcutList } from '../shortcuts';

export function createAboutDialog(_ctx: UiContext): DialogHandle {
  const modal = createModal({ title: `About ${APP_NAME}`, size: 'md', className: 'about' });
  const mod = isApplePlatform(navigator.platform || navigator.userAgent) ? '⌘' : 'Ctrl';
  const section = (title: string, ...children: Node[]) =>
    h('section', { class: 'section' }, h('div', { class: 'section__head' }, h('h3', { class: 'section__title', text: title })), ...children);

  const shortcuts = h('dl', { class: 'about__keys' });
  for (const item of shortcutList(mod)) {
    const keys = h('dt', {});
    item.keys.forEach((key) => keys.append(key === '–' ? h('span', { class: 'about__to', text: 'to' }) : h('kbd', { class: 'kbd', text: key })));
    shortcuts.append(h('div', { class: 'about__key' }, keys, h('dd', { text: item.action })));
  }

  const bandLinks = h(
    'p',
    { class: 'about__links' },
    externalLink(BAND.website, `${BAND.name} website`, icon('external', 'sm'), BAND.websiteLabel),
    externalLink(BAND.bandcamp, `${BAND.name} on Bandcamp`, icon('note', 'sm'), 'Bandcamp'),
    externalLink(BAND.instagram, `${BAND.name} on Instagram`, icon('instagram', 'sm'), BAND.instagramHandle),
  );
  const band = h(
    'section',
    { class: 'section about__band' },
    logo(BAND.name),
    h(
      'div',
      { class: 'about__band-text' },
      h('p', { class: 'about__text', text: `A dance party by ${BAND.name}. Find their music, shows and videos here:` }),
      bandLinks,
    ),
  );

  modal.body.append(
    band,
    section(
      'What this is',
      h('p', { class: 'about__text', text: `${APP_TAGLINE} Put up to ${MAX_DANCERS} dancers on the floor, give each one a character and a dance, tune how they move and look, set the scene, and share it with a link.` }),
      h('p', { class: 'about__text', text: `Any dance works on any character: the motion is retargeted on the fly. The music is by ${BAND.name}, from their albums on Bandcamp, next to a few synth tracks generated in code.` }),
    ),
    section('Keyboard shortcuts', shortcuts, h('p', { class: 'about__text about__muted', text: 'Shortcuts pause while you type in a field or a dialog is open.' })),
  );
  const done = h('button', { class: 'btn btn--primary', attrs: { type: 'button' }, text: 'Got it' });
  done.addEventListener('click', () => modal.close());
  modal.actions.append(done);
  modal.hint.append(h('span', { text: `Logo and music © ${BAND.name}. Have fun.` }));
  return { open: () => modal.open(), destroy: () => modal.destroy() };
}
