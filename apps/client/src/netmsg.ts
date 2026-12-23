/**
 * 연결이 안 될 때의 안내 글 (3.2.0). DOM 을 쓰지 않는다 (net.ts 가 잰 시간과 브라우저의 온라인 여부만 받는다).
 *
 * 무료 서버는 15분 동안 아무도 없으면 잠들고, 깨는 데 보통 15초쯤, 길면 1분까지 걸린다. 그동안은 "잠든 서버" 글이 맞지만,
 * 그보다 오래 붙지 못하면 잠든 서버 탓보다는 통신 문제일 가능성이 크다. 그때는 네트워크를 확인해 보라고 한다.
 * 브라우저가 오프라인이라고 알려 주면 바로 그렇게 말한다.
 */
import { RESUME_WINDOW_MS } from '@code-freeze/shared';

/** 이만큼 붙지 못하면 잠든 서버가 아니라 통신을 의심한다 (깨는 데 길어야 1분쯤 + 여유) */
export const WAKE_MS = 75_000;
/** 판을 하던 중에 끊겼으면 서버는 깨어 있었다: 이만큼 지나면 통신을 의심한다 */
export const DROP_MS = 20_000;

/** 타이틀이 먼저 뜨고 서버는 아직 깨는 중일 때 (4.3.0) */
export const WAKING_TEXT = '잠든 서버를 깨우는 중이에요. 그동안 맵과 도구를 골라 두세요';

export const NET_TEXT = {
  waking: '서버에 연결하는 중… (잠든 서버는 깨는 데 20초쯤 걸려요)',
  offline: '인터넷에 연결되어 있지 않아요. Wi-Fi 나 데이터를 확인해 주세요',
  slow: '서버에 연결이 잘 안 돼요. Wi-Fi 나 데이터를 확인해 주세요 (계속 다시 시도하는 중)',
  dropped: '연결이 끊겼어요. 다시 연결하는 중…',
  droppedSlow: `다시 연결이 잘 안 돼요. Wi-Fi 나 데이터를 확인해 주세요 (하던 판은 멈춘 채로 ${Math.round(RESUME_WINDOW_MS / 60_000)}분 지켜 둬요)`,
} as const;

/**
 * 연결하는 중에 보일 글. waited: 붙지 못한 채 지난 시간(ms), online: 브라우저가 아는 온라인 여부 (navigator.onLine),
 * playing: 판을 하던 중에 끊겼는지
 */
export function connectingText(waited: number, online: boolean, playing: boolean): string {
  if (!online) return NET_TEXT.offline;
  if (playing) return waited >= DROP_MS ? NET_TEXT.droppedSlow : NET_TEXT.dropped;
  return waited >= WAKE_MS ? NET_TEXT.slow : NET_TEXT.waking;
}
