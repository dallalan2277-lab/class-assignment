/** 표에서 직접 처리할 키만 고른다. 'none'이면 브라우저의 기본 동작을 그대로 둔다. */
export function decideCellKey({ key, shiftKey, ctrlKey, altKey, metaKey, isComposing, keyCode, kind, isDirty }) {
  if (isComposing || keyCode === 229) return { action: 'none' };
  if (ctrlKey && key === 'Enter') return { action: 'open_detail' };

  const select = kind === 'grade' || kind === 'gender';
  const input = kind === 'text' || kind === 'int' || kind === 'number';
  if (input && key === 'Enter') return { action: shiftKey ? 'commit_up' : 'commit_down' };
  if (input && key === 'Escape') return { action: 'cancel' };
  if (!altKey && !ctrlKey && !metaKey && (select || (input && !isDirty))) {
    if (key === 'ArrowDown') return { action: 'move_down' };
    if (key === 'ArrowUp') return { action: 'move_up' };
  }
  return { action: 'none' };
}
