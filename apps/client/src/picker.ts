/**
 * 맵 고르기 (라디오 버튼 묶음). 맵마다 작은 픽셀 그림(maps.ts 의 mapThumb)과 짧은 이름을 단다.
 * 맵 목록은 MAP_IDS 에서 읽는다. 글자는 textContent 로만 넣는다.
 */
import { MAP_IDS, MAPS, type MapId } from '@code-freeze/shared';
import { mapThumb, stepMap } from './maps';
import { bake } from './sprites';

export class MapPicker {
  private readonly btns = new Map<MapId, HTMLButtonElement>();
  private cur: MapId;
  /** 사람이 고른 맵이 바뀌었을 때 (set 으로 바꾼 것은 알리지 않는다) */
  onChange: (map: MapId) => void = () => {};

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
      b.append(art, name);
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

  private choose(map: MapId): void {
    if (map === this.cur) return;
    this.cur = map;
    this.paint();
    this.onChange(map);
  }

  private paint(): void {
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
      name.textContent = def.name;
      const desc = document.createElement('span');
      if (descId) desc.id = descId;
      desc.textContent = def.desc;
      // 이름과 설명 사이에 띄어쓰기 (읽어 줄 때 붙어 버리지 않게. 화면에서는 CSS 가 줄을 바꾸거나 ' · ' 를 넣는다)
      this.info.replaceChildren(name, ' ', desc);
    }
  }
}
