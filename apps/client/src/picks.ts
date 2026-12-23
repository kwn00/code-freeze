/**
 * 다음 판에 쓸 맵과 package.json (4.3.0). DOM 을 쓰지 않는다: 화면(main.ts)은 여기의 값을 그리고, 누른 것을 알려 준다.
 *
 * 규칙은 하나다. 손으로 고른 것만 내 것(own)이고, 내 것만 브라우저에 남는다.
 * 오늘의 빌드가 골라 준 것, 이어 하는 판의 것은 보이기만 할 뿐 내 것을 덮어쓰지 않는다.
 */
import { isDeck, type Daily, type MapId, type TowerId } from '@code-freeze/shared';
import { sortDeck } from './kit';

export interface Setup {
  map: MapId;
  deck: TowerId[];
}

export const sameDeck = (a: readonly TowerId[], b: readonly TowerId[]): boolean => sortDeck(a).join() === sortDeck(b).join();
export const isDailyOf = (d: Daily, map: MapId, deck: readonly TowerId[]): boolean => d.map === map && sameDeck(d.deck, deck);

export class Picks {
  /** 지금 골라져 있는 것 (package.json 은 고르는 동안 덜 골라져 있을 수 있다) */
  map: MapId;
  deck: TowerId[];
  /** 켜 둔 오늘의 빌드. 켜져 있으면 골라져 있는 것이 꼭 그 빌드다 */
  daily: Daily | null = null;
  /** 마지막으로 켰던 빌드: 도구나 맵을 눌러 꺼졌어도, 도로 고르면 다시 켜진다 */
  private held: Daily | null = null;
  /** 골라져 있는 맵 · 도구가 오늘의 빌드가 골라 준 것인가 (내가 고른 것이 아니다) */
  private lent = { map: false, deck: false };
  /** 켜기 전에 골라져 있던 것 (끄면 여기로) */
  private back: Setup | null = null;
  /** 손을 대서 꺼지기 전의 내 것 (도로 고르면 그사이 남긴 것도 되돌린다) */
  private undo: Setup | null = null;
  /** 마지막으로 다 골라져 있던 package.json */
  private whole: TowerId[];

  /** own: 이 브라우저에 남아 있던 것. save: 내 것이 바뀔 때마다 */
  constructor(
    private own: Setup,
    private readonly save: (own: Setup) => void,
  ) {
    this.map = own.map;
    this.deck = this.whole = sortDeck(own.deck);
  }

  /** 판을 시작할 때 쓸 package.json (덜 골라져 있으면 마지막으로 다 골라져 있던 것) */
  get ready(): TowerId[] {
    return isDeck(this.deck) ? this.deck : this.whole;
  }

  /** 맵을 손으로 골랐다 */
  pickMap(map: MapId): void {
    if (map === this.map) return;
    this.map = map;
    if (this.rejoin()) return;
    this.leave();
    this.lent.map = false;
    this.keep({ ...this.own, map });
  }

  /** 도구를 손으로 넣거나 뺐다 */
  pickDeck(deck: readonly TowerId[]): void {
    this.setDeck(deck);
    if (this.rejoin()) return;
    this.leave();
    if (!isDeck(this.deck)) return;
    // 설명을 보려고 뺐다가 도로 넣은 것이면 아직 오늘의 빌드가 골라 준 것이다
    this.lent.deck = this.held !== null && sameDeck(this.deck, this.held.deck);
    if (!this.lent.deck) this.keep({ ...this.own, deck: this.deck });
  }

  /** 오늘의 빌드를 켠다 (켜 둔 채 날이 바뀌었으면 새 날의 것으로) */
  turnOn(d: Daily): void {
    if (!this.daily) {
      const was = this.back ?? this.own;
      this.back = { map: this.lent.map ? was.map : this.map, deck: this.lent.deck ? was.deck : this.ready };
    }
    this.daily = this.held = d;
    this.lent = { map: true, deck: true };
    this.undo = null;
    this.map = d.map;
    this.setDeck(d.deck);
  }

  /** 끈다: 켜기 전에 골라져 있던 것으로 */
  turnOff(): void {
    const { map, deck } = this.back ?? this.own;
    this.show(map, deck, null);
  }

  /** 손으로 고른 것이 아니라 보이기만 한다: 이어 하는 판의 것 등. daily: 그것이 오늘의 빌드로 시작한 판이면 */
  show(map: MapId, deck: readonly TowerId[], daily: Daily | null): void {
    this.map = map;
    this.setDeck(deck);
    this.daily = this.held = daily;
    this.lent = { map: daily !== null, deck: daily !== null };
    this.back = this.undo = null;
  }

  /** 덜 고른 채로 그만두었다: 마지막으로 다 골라져 있던 것으로 */
  cancel(): void {
    if (isDeck(this.deck)) return;
    this.deck = this.whole;
    this.rejoin();
  }

  /** 이것으로 판을 시작했다: 도로 골라도 그 전의 내 것으로 되돌리지 않는다 */
  start(): void {
    this.undo = null;
  }

  private setDeck(deck: readonly TowerId[]): void {
    this.deck = sortDeck(deck);
    if (isDeck(this.deck)) this.whole = this.deck;
  }
  private keep(own: Setup): void {
    this.own = own;
    this.save(own);
  }
  private leave(): void {
    if (!this.daily) return;
    this.undo = this.own;
    this.daily = null;
  }
  private rejoin(): boolean {
    if (!this.held || !isDailyOf(this.held, this.map, this.deck)) return false;
    if (!this.daily && this.undo) this.keep(this.undo);
    this.undo = null;
    this.daily = this.held;
    this.lent = { map: true, deck: true };
    return true;
  }
}
