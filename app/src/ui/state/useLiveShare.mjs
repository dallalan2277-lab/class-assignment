// useLiveShare.mjs — 실시간 현황판 공유 상태가 바뀔 때마다 화면을 다시 그리게 하는 훅(Preact 전용)
import { useEffect, useState } from 'preact/hooks';
import { liveShare } from './liveShare.mjs';

export function useLiveShare() {
  const [s, setS] = useState(liveShare.get());
  useEffect(() => { setS(liveShare.get()); return liveShare.subscribe(setS); }, []);
  return s;
}
