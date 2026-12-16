// useStore.mjs — 저장소가 바뀔 때마다 화면을 다시 그리게 하는 훅 (Preact 전용, appStore 는 Preact 를 모른다)
import { useEffect, useState } from 'preact/hooks';
import { store } from './appStore.mjs';

export function useStore() {
  const [state, setState] = useState(store.get());
  useEffect(() => {
    setState(store.get());
    return store.subscribe(setState);
  }, []);
  return state;
}

export { store };
export const actions = store.actions;
export const selectors = store.selectors;
