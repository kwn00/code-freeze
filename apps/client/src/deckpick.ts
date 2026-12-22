/**
 * package.json 고르기 (3.0.0, 타이틀): 도구마다 작은 픽셀 그림과 짧은 이름을 단 칸. 누르면 넣고 빼고, DECK_SIZE 개를 골라야 시작한다.
 * 도구 목록 · 이름 · 설명은 shared 의 DECK_TOWER_IDS / TOWERS 에서 읽는다 (전설 도구는 고를 수 없다). 글자는 textContent 로만 넣는다.
 * 고르는 규칙(넣기 · 빼기 · 다 찼을 때)은 kit.ts 의 toggleDeck 이 정한다 (단위 테스트).
 */
import { DECK_SIZE, DECK_TOWER_IDS, TOWERS, isDeck, type TowerId } from '@code-freeze/shared';
import { deckHint, recipeLine, recipeNote, sortDeck, toggleDeck } from './kit';

/** 아무것도 가리키지 않을 때의 설명: 뽑기가 어떻게 되는지 (확률을 숨기지 않는다) */
const DRAW_TEXT = `npm install 을 하면 고른 ${DECK_SIZE}개가 한 바퀴에 한 번씩, 순서만 무작위로 깔려요`;

/** 조합법 한 줄 (전설 색) */
function recipeEl(text: string): HTMLElement {
  const r = document.createElement('small');
  r.className = 'deck-info__recipe';
  r.textContent = text;
  return r;
}

/** 도구 하나의 설명: 이름 · 하는 일, 드는 조합법 */
function towerInfo(kind: TowerId): (string | Node)[] {
  const def = TOWERS[kind];
  const name = document.createElement('b');
  name.textContent = `${def.icon} ${def.name}`;
  const desc = document.createElement('span');
  desc.textContent = def.desc;
  const note = recipeNote(kind);
  return [name, ' ', desc, ...(note ? [recipeEl(note)] : [])];
}

/** 아무것도 가리키지 않을 때: 뽑기가 어떻게 되는지와, 이 덱에 든 조합법 (4.0.0) */
function deckInfo(deck: readonly TowerId[]): (string | Node)[] {
  const recipe = recipeLine(deck);
  return [DRAW_TEXT, ...(recipe ? [recipeEl(recipe)] : [])];
}

/** 자리만 잡는 보이지 않는 글 */
function sizer(...text: (string | Node)[]): HTMLElement {
  const el = document.createElement('span');
  el.className = 'deck-info__size';
  el.setAttribute('aria-hidden', 'true');
  el.append(...text);
  return el;
}

export class DeckPicker {
  private readonly btns = new Map<TowerId, HTMLButtonElement>();
  private cur: TowerId[];
  /** 설명 칸에 보여 줄 도구 (마우스 · 초점 · 마지막으로 누른 것) */
  private shown: TowerId | null = null;
  /** 다 찼는데 더 넣으려고 했다 (잠깐 안내) */
  private fullAt = 0;
  /** 사람이 고른 것이 바뀌었을 때 (set 으로 바꾼 것은 알리지 않는다) */
  onChange: (deck: TowerId[]) => void = () => {};
  /** 설명 글이 들어가는 곳 (info 안) */
  private readonly text = document.createElement('span');
  /** 지금 덱의 쉬는 글만큼 자리를 잡는다 */
  private readonly rest = sizer();

  /**
   * root: 칸이 들어갈 곳. count: "n/5" 를 쓸 곳. info: 고른 · 가리킨 도구의 설명이나 안내.
   * art: 도구 그림 (sprites.ts 의 것을 복사해 그린다)
   */
  constructor(
    private readonly root: HTMLElement,
    private readonly count: HTMLElement,
    private readonly info: HTMLElement,
    art: (kind: TowerId) => HTMLCanvasElement,
    deck: readonly TowerId[],
  ) {
    this.cur = sortDeck(deck);
    root.setAttribute('role', 'group');
    // 설명 칸의 높이를 나올 수 있는 가장 긴 글(도구 설명 모두와 지금 덱의 안내)에 맞춰, 도구를 가리키거나 놓아도 늘 같게 한다 (4.1.0).
    // 글에 따라 높이가 바뀌면, 시작 버튼을 누르는 순간 도구 칸이 초점을 잃어 글이 길어지고
    // 버튼이 손가락 밑에서 내려가 첫 누름이 먹지 않는다 (세로 폰). 덱을 바꿀 때는 바뀌어도 된다: 그때 누르고 있는 것은 도구다
    this.text.className = 'deck-info__text';
    info.replaceChildren(...DECK_TOWER_IDS.map((id) => sizer(...towerInfo(id))), this.rest, this.text);
    for (const id of DECK_TOWER_IDS) {
      const def = TOWERS[id];
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'deck-pick__opt';
      b.title = `${def.name} — ${def.desc}`;
      b.setAttribute('aria-label', def.name);
      const src = art(id);
      const c = document.createElement('canvas');
      c.width = src.width;
      c.height = src.height;
      c.className = 'deck-pick__art';
      c.setAttribute('aria-hidden', 'true');
      c.getContext('2d')!.drawImage(src, 0, 0);
      const name = document.createElement('span');
      name.className = 'deck-pick__name';
      name.textContent = def.short;
      b.append(c, name);
      b.addEventListener('click', () => this.toggle(id));
      b.addEventListener('pointerenter', (e) => {
        if (e.pointerType === 'mouse') this.show(id);
      });
      b.addEventListener('pointerleave', (e) => {
        if (e.pointerType === 'mouse') this.show(null);
      });
      b.addEventListener('focus', () => this.show(id));
      b.addEventListener('blur', () => this.show(null));
      root.append(b);
      this.btns.set(id, b);
    }
    this.paint();
  }

  get value(): TowerId[] {
    return [...this.cur];
  }

  /** DECK_SIZE 개를 다 골랐다 (시작할 수 있다) */
  get ok(): boolean {
    return isDeck(this.cur);
  }

  /** 바깥에서 바꾼다 (onChange 는 부르지 않는다) */
  set(deck: readonly TowerId[]): void {
    this.cur = sortDeck(deck);
    this.paint();
  }

  private show(kind: TowerId | null): void {
    this.shown = kind;
    this.paintInfo();
  }

  private toggle(kind: TowerId): void {
    const r = toggleDeck(this.cur, kind);
    this.shown = kind;
    if (r.full) {
      this.fullAt = performance.now();
      this.btns.get(kind)?.classList.add('is-deny');
      window.setTimeout(() => this.btns.get(kind)?.classList.remove('is-deny'), 300);
      this.paintInfo();
      return;
    }
    this.fullAt = 0;
    this.cur = r.deck;
    this.paint();
    this.onChange(this.value);
  }

  private paint(): void {
    for (const [id, b] of this.btns) {
      const on = this.cur.includes(id);
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', String(on));
    }
    this.count.textContent = `${this.cur.length}/${DECK_SIZE}`;
    this.count.classList.toggle('is-bad', !this.ok);
    this.rest.replaceChildren(...deckInfo(this.cur));
    this.paintInfo();
  }

  private paintInfo(): void {
    const full = this.fullAt > 0 && performance.now() - this.fullAt < 4000;
    const hint = deckHint(this.cur);
    const box = this.text;
    this.info.classList.toggle('is-warn', full || (!!hint && this.shown === null));
    if (full) {
      box.replaceChildren(`${DECK_SIZE}개를 다 골랐어요. 하나를 빼고 넣어 주세요`);
      return;
    }
    if (this.shown) {
      box.replaceChildren(...towerInfo(this.shown));
      return;
    }
    // 아무것도 가리키지 않을 때: 덜 골랐으면 안내, 다 골랐으면 deckInfo
    if (hint) {
      box.replaceChildren(hint);
      return;
    }
    box.replaceChildren(...deckInfo(this.cur));
  }
}
