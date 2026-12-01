import { jobById, ROLE_COLORS, type JobId } from '../../shared/jobs';
import { hotbarEditor } from './hotbar-editor';
import type { Audio } from '../audio';
import { h, store } from '../dom';
/** Kept here rather than in game/view.ts so the settings dialog does not pull in the 3D code. */
export const AUTO_HEAL_KEY = 'octaraid.autoheal';
import { keyEditor } from './keys';

/** The job glyph on its role colour, e.g. a blue 盾. */
export function jobBadge(id: JobId, size: 'sm' | 'md' | 'lg' = 'md'): HTMLElement {
  const job = jobById(id);
  return h('span', { class: `job-badge ${size}`, style: { background: ROLE_COLORS[job.role] }, title: job.name }, job.icon);
}

export type Quality = 'high' | 'medium' | 'low';
export const QUALITY_NAMES: Readonly<Record<Quality, string>> = { high: '高', medium: '中', low: '低' };

export function loadQuality(): Quality {
  const q = store.get('octaraid.quality');
  return q === 'medium' || q === 'low' ? q : 'high';
}

/** How much of the effects a quality setting shows (particles; the telegraphs themselves never thin out). */
export function effectDensity(q: Quality): number {
  return q === 'high' ? 1 : q === 'medium' ? 0.6 : 0.35;
}

export const SHAKE_KEY = 'octaraid.shake';
/** How much of other players' skill effects to draw (v0.9.1): mine always show in full. */
export type Others = 'all' | 'lite' | 'off';
export const OTHERS_NAMES: Readonly<Record<Others, string>> = { all: '全部', lite: '簡化', off: '關閉' };
export function loadOthers(): Others {
  const v = store.get('octaraid.others');
  return v === 'lite' || v === 'off' ? v : 'all';
}
/** The camera shakes and the screen flashes on heavy hits (v0.9); off for whoever finds it tiring. */
export function shakeOn(): boolean {
  return store.get(SHAKE_KEY) !== 'off';
}

/** Rendering resolution for a quality setting (office PCs with integrated graphics can go lower). */
export function pixelRatioFor(q: Quality): number {
  const dpr = window.devicePixelRatio || 1;
  return q === 'high' ? Math.min(dpr, 2) : q === 'medium' ? 1 : 0.75;
}

/**
 * Sound, picture quality and key settings; `onClose` runs when the dialog goes (e.g. to refresh key
 * hints). With `job` (in a room or a fight), the hotbar keys name that job's skills and 技能配置 opens.
 */
export function settingsModal(audio: Audio, onClose?: () => void, job?: JobId): void {
  const sfx = h('button', { class: 'btn' });
  const paintSfx = () => {
    sfx.textContent = `音效：${audio.sfxOn ? '開' : '關'}`;
  };
  sfx.onclick = () => {
    audio.toggleSfx();
    paintSfx();
  };
  paintSfx();

  const autoHeal = h('button', { class: 'btn' });
  const paintAutoHeal = () => {
    autoHeal.textContent = `補師單體治療自動選人：${store.get(AUTO_HEAL_KEY) === 'off' ? '關' : '開'}`;
  };
  autoHeal.onclick = () => {
    store.set(AUTO_HEAL_KEY, store.get(AUTO_HEAL_KEY) === 'off' ? 'on' : 'off');
    paintAutoHeal();
  };
  paintAutoHeal();

  const shake = h('button', { class: 'btn' });
  const paintShake = () => {
    shake.textContent = `畫面震動與閃光：${shakeOn() ? '開' : '關'}`;
  };
  shake.onclick = () => {
    store.set(SHAKE_KEY, shakeOn() ? 'off' : 'on');
    paintShake();
  };
  paintShake();

  const quality = h('div', { class: 'seg' });
  const paintQuality = () => {
    const now = loadQuality();
    quality.replaceChildren(
      ...(['high', 'medium', 'low'] as const).map((q) =>
        h(
          'button',
          {
            class: q === now ? 'on' : '',
            onclick: () => {
              store.set('octaraid.quality', q);
              window.dispatchEvent(new Event('octaraid:quality'));
              paintQuality();
            },
          },
          QUALITY_NAMES[q],
        ),
      ),
    );
  };
  paintQuality();

  const others = h('div', { class: 'seg' });
  const paintOthers = () => {
    const now = loadOthers();
    others.replaceChildren(
      ...(['all', 'lite', 'off'] as const).map((o) =>
        h(
          'button',
          {
            class: o === now ? 'on' : '',
            onclick: () => {
              store.set('octaraid.others', o);
              window.dispatchEvent(new Event('octaraid:others'));
              paintOthers();
            },
          },
          OTHERS_NAMES[o],
        ),
      ),
    );
  };
  paintOthers();

  let keys = keyEditor(job);
  const close = () => {
    back.remove();
    onClose?.();
  };
  const back = h(
    'div',
    { class: 'modal-back', onclick: (e: Event) => e.target === back && close() },
    h(
      'div',
      { class: 'modal wide' },
      h('h3', null, '設定'),
      h('div', { class: 'row' }, sfx, h('span', { class: 'muted small' }, '畫質'), quality),
      h('p', { class: 'muted small' }, '畫面卡頓時把畫質調低（特效的粒子也會變少）；只影響這台電腦。'),
      h('div', { class: 'row' }, shake),
      h('p', { class: 'muted small' }, '王的重擊會震動鏡頭、全場攻擊會閃一下畫面；覺得刺眼或頭暈可以關掉。'),
      h('div', { class: 'row' }, h('span', { class: 'muted small' }, '其他人的技能特效'), others),
      h('p', { class: 'muted small' }, '人多時畫面太亂可以調成簡化或關閉：自己的技能、打在自己身上的治療與護盾、極限技，還有王的預兆與機制，都照常顯示。'),
      h('div', { class: 'row' }, autoHeal),
      h('p', { class: 'muted small' }, '開：沒選隊友時，單體治療給射程內 HP 比例最低的人；關：給自己。'),
      h('h4', null, '按鍵'),
      job
        ? h(
            'div',
            { class: 'row' },
            h('button', { class: 'btn small', onclick: () => hotbarEditor(job, () => keys.replaceWith((keys = keyEditor(job)))) }, `技能配置：${jobById(job).name}`),
            h('span', { class: 'muted small' }, '拖曳安排哪個技能放在哪一格熱鍵'),
          )
        : h('p', { class: 'muted small' }, '技能放在哪一格熱鍵，進待機室或離線練習選好職業後，用「技能配置」安排。'),
      keys,
      // CC BY 3.0 asks for the authors, the license and whether the pictures were changed (CREDITS.md)
      h(
        'p',
        { class: 'muted small' },
        '技能圖示：',
        h('a', { href: 'https://game-icons.net', target: '_blank', rel: 'noopener' }, 'game-icons.net'),
        '（Lorc、Delapouite、Skoll、DarkZaitzev、Zeromancer），',
        h('a', { href: 'https://creativecommons.org/licenses/by/3.0/deed.zh_TW', target: '_blank', rel: 'noopener' }, 'CC BY 3.0'),
        '，已改色並加上底色',
      ),
      h('div', { class: 'row end' }, h('button', { class: 'btn primary', onclick: close }, '完成')),
    ),
  );
  document.body.append(back);
}
