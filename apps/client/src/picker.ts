/**
 * 맵 고르기 (라디오 버튼 묶음). 맵마다 작은 픽셀 그림(maps.ts 의 mapThumb)과 짧은 이름을 단다.
 * 맵 목록은 MAP_IDS 에서 읽는다. 글자는 textContent 로만 넣는다.
 */
import { DEPLOY_WAVE, MAP_IDS, MAPS, WIN_WAVE, type MapId } from '@code-freeze/shared';
import { mapThumb, stepMap } from './maps';
import { bake } from './sprites';

export class MapPicker {
  private readonly btns = new Map<MapId, HTMLButtonElement>();
  private cur: MapId;
  /** 사람이 고른 맵이 바뀌었을 때 (set 으로 바꾼 것은 알리지 않는다) */
  onChange: (map: MapId) => void = () => {};
  /** 이름 옆에 붙일 글 (내 최고 · 다음 목표) 과 설명 대신 보일 글 (오늘의 빌드). 없으면 '' (4.3.0) */
  note: (map: MapId) => string = () => '';
  instead: (map: MapId) => string = () => '';

  /**
   * root: 버튼이 들어갈 곳 (role=radiogroup). info: 고른 맵의 이름과 설명을 보여 줄 곳.
   * tile: 그림에서 칸 하나의 픽셀 수.
   */
  constructor(
    private readonly root: HTMLElement,
    private readonly info: HTMLElement | null,
    tile: number,
    map: MapId,
  ) {
    this.cur = map;
    root.setAttribute('role', 'radiogroup');
    for (const id of MAP_IDS) {
      const def = MAPS[id];
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'map-pick__opt';
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-label', def.name);
      b.title = `${def.name} — ${def.desc}`;
      const art = bake(mapThumb(id, tile));
      art.className = 'map-pick__art';
      art.setAttribute('aria-hidden', 'true');
      const name = document.createElement('span');
      name.className = 'map-pick__name';
      name.textContent = def.short;
      const best = document.createElement('span');
      best.className = 'map-pick__best';
      best.hidden = true;
      best.setAttribute('aria-hidden', 'true'); // 버튼의 이름(aria-label)에 넣어 읽어 준다
      b.append(art, name, best);
      b.addEventListener('click', () => this.choose(id));
      b.addEventListener('keydown', (e) => {
        const next = stepMap(this.cur, e.key);
        if (!next) return;
        e.preventDefault();
        this.choose(next);
        this.btns.get(next)?.focus();
      });
      root.append(b);
      this.btns.set(id, b);
    }
    this.paint();
  }

  get value(): MapId {
    return this.cur;
  }

  /** 바깥에서 바꾼다 (onChange 는 부르지 않는다) */
  set(map: MapId): void {
    this.cur = map;
    this.paint();
  }

  /** 맵마다 내 최고 스프린트를 귀퉁이에 (4.3.0) */
  setBests(bests: Partial<Record<MapId, number>>): void {
    for (const [id, b] of this.btns) {
      const n = bests[id];
      const el = b.querySelector('.map-pick__best') as HTMLElement;
      el.hidden = n === undefined;
      el.textContent = n === undefined ? '' : String(n);
      el.className = `map-pick__best${n !== undefined && n >= DEPLOY_WAVE ? ' is-deploy' : n !== undefined && n >= WIN_WAVE ? ' is-freeze' : ''}`;
      b.setAttribute('aria-label', n === undefined ? MAPS[id].name : `${MAPS[id].name}, 내 최고 ${n} 스프린트`);
    }
    this.paint();
  }

  private choose(map: MapId): void {
    if (map === this.cur) return;
    this.cur = map;
    this.paint();
    this.onChange(map);
  }

  /** 고른 것과 설명 칸을 다시 그린다 (note · instead 가 바뀌었을 때도) */
  paint(): void {
    // 설명 칸은 고른 맵의 것이라 고른 버튼에만 잇는다 (다른 버튼이 남의 설명을 읽지 않게)
    const descId = this.info?.id ? `${this.info.id}-desc` : '';
    for (const [id, b] of this.btns) {
      const on = id === this.cur;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1; // 묶음 안에서는 방향키로 옮긴다 (Tab 은 고른 것 하나에만 멈춘다)
      if (on && descId) b.setAttribute('aria-describedby', descId);
      else b.removeAttribute('aria-describedby');
    }
    if (this.info) {
      const def = MAPS[this.cur];
      const name = document.createElement('b');
      const note = this.note(this.cur);
      name.textContent = note ? `${def.name} · ${note}` : def.name;
      const desc = document.createElement('span');
      if (descId) desc.id = descId;
      desc.textContent = this.instead(this.cur) || def.desc;
      // 이름과 설명 사이에 띄어쓰기 (읽어 줄 때 붙어 버리지 않게. 화면에서는 CSS 가 줄을 바꾸거나 ' · ' 를 넣는다)
      this.info.replaceChildren(name, ' ', desc);
    }
  }
}
