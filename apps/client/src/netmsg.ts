/**
 * 연결이 안 될 때의 안내 글 (3.2.0). DOM 을 쓰지 않는다 (net.ts 가 잰 시간과 브라우저의 온라인 여부만 받는다).
 *
 * 무료 서버는 15분 동안 아무도 없으면 잠들고, 깨는 데 보통 15초쯤, 길면 1분까지 걸린다. 그동안은 "잠든 서버" 글이 맞지만,
 * 그보다 오래 답이 없으면 잠든 서버 탓보다는 통신 문제일 가능성이 크다. 그때는 네트워크를 확인해 보라고 한다.
 * 다만 서버의 앞단(Render)이 대신 답하고 있으면 통신은 멀쩡하다: 드물게 10분 넘게 깨어나지 않는 것을 봤다. 그때는 늦게 깨어난다고 한다 (4.3.1).
 * 브라우저가 오프라인이라고 알려 주면 바로 그렇게 말한다.
 */
import { RESUME_WINDOW_MS } from '@code-freeze/shared';

/** 이만큼 붙지 못하면 잠든 서버가 아니라 통신을 의심한다 (깨는 데 길어야 1분쯤 + 여유) */
export const WAKE_MS = 75_000;
/** 판을 하던 중에 끊겼으면 서버는 깨어 있었다: 이만큼 지나면 통신을 의심한다 */
export const DROP_MS = 20_000;

/** 타이틀이 먼저 뜨고 서버는 아직 깨는 중일 때 (4.3.0) */
export const WAKING_TEXT = '잠든 서버를 깨우는 중이에요. 그동안 맵과 도구를 골라 두세요';
/** 그 뒤로도 오래 깨어나지 않을 때 (4.3.1) */
export const LATE_TEXT = '서버가 평소보다 늦게 깨어나고 있어요. 깨어나면 이 글이 사라져요';
export const LATE_BOARD_TEXT = '서버가 평소보다 늦게 깨어나고 있어요. 잠시 뒤에 다시 시도해 주세요.';
/** 서버가 깨어 있으면 1초 안에 답한다. 이만큼 지나면 깨는 중이라고 알린다 */
export const SAY_MS = 1_500;

export const NET_TEXT = {
  waking: '서버에 연결하는 중… (잠든 서버는 깨는 데 20초쯤 걸려요)',
  offline: '인터넷에 연결되어 있지 않아요. Wi-Fi 나 데이터를 확인해 주세요',
  slow: '서버에 연결이 잘 안 돼요. Wi-Fi 나 데이터를 확인해 주세요 (계속 다시 시도하는 중)',
  // 앞단은 답하고 있으니 통신 탓이 아니다 (4.3.1)
  late: '서버가 평소보다 늦게 깨어나고 있어요. 계속 다시 시도하는 중이에요',
  restarting: '서버가 다시 켜지는 중이에요. 켜지면 다시 연결할게요 (하던 판은 이어지지 않을 수 있어요)',
  dropped: '연결이 끊겼어요. 다시 연결하는 중…',
  droppedSlow: `다시 연결이 잘 안 돼요. Wi-Fi 나 데이터를 확인해 주세요 (하던 판은 멈춘 채로 ${Math.round(RESUME_WINDOW_MS / 60_000)}분 지켜 둬요)`,
} as const;

/** 시작을 누르기 전, 타이틀에서 서버의 답을 기다리는 동안 보일 글. waited: 기다린 시간(ms), front: 앞단은 답하는지 */
export function titleText(waited: number, online: boolean, front: boolean): string {
  if (waited < SAY_MS) return '';
  if (!online) return NET_TEXT.offline;
  return waited < WAKE_MS ? WAKING_TEXT : front ? LATE_TEXT : NET_TEXT.slow;
}

/**
 * 연결하는 중에 보일 글. waited: 붙지 못한 채 지난 시간(ms), online: 브라우저가 아는 온라인 여부 (navigator.onLine),
 * playing: 판을 하던 중에 끊겼는지, front: 서버의 앞단은 답하는지 (통신은 멀쩡하다)
 */
export function connectingText(waited: number, online: boolean, playing: boolean, front = false): string {
  if (!online) return NET_TEXT.offline;
  if (playing) return waited < DROP_MS ? NET_TEXT.dropped : front ? NET_TEXT.restarting : NET_TEXT.droppedSlow;
  return waited < WAKE_MS ? NET_TEXT.waking : front ? NET_TEXT.late : NET_TEXT.slow;
}
