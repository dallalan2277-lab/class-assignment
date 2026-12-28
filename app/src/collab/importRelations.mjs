// importRelations.mjs — 명단 파일에 함께 든 관계를 표의 관계로 바꾸기(순수 계산. 화면·저장은 부르는 쪽).
//  ① 그룹 시트: 머리글에 '학생1·학생2…'가 있는 시트. 한 줄이 한 그룹이고, 떼어 놓는지 모으는지는 시트 이름으로 안다.
//  ② 명단 시트의 열: '구여친/구남친'(적힌 학생과 남친/여친) · '동명이인'(이름이 같은 학생끼리 되도록 다른 반) · '고정 반'.
// 명단에 없는 이름은 조용히 빼지 않고 시트·줄과 함께 알린다.
// '그룹명'에는 사유가 적혀 있을 수 있어 읽지 않는다. 관계 메모에는 '동명이인'만 적는다.
import { GROUP_SEPARATE, LIMITS, MARKS, RELATION_LABELS, RELATION_LIMITS, nameKey, relationMates } from './cells.mjs';

const clean = (v) => String(v ?? '').normalize('NFC').replace(/[０-９]/g, (c) => String(c.charCodeAt(0) - 0xff10)).trim();
const MEMBER_HEAD = /^학생\s*\d+$/;
const EMPTY = /^(?:[-–—.×xX]|없음)?$/;
/** 이름 뒤에 적은 두 숫자. 김가상(1-3)·김가상(이전 1반 3번)은 이전 반과 번호, 김가상(1학년 3반)은 학년과 반 */
const NAME_SEAT = /^(.+?)\s*[(（]?\s*(이전\s*)?(\d{1,2})\s*(-|–|—|반|학년)\s*(\d{1,2})\s*(번|반)?\s*[)）]?$/;
/** 시트 이름에 섞이면 뜻이 뒤집힐 수 있는 말 */
const NOT = /안[되돼됨될된할함하해]|못|않|말[것기아자고]|금지|불[가필허]|제외|아[닌님]|없|반대(?!상)|해제|거부|[×✕✖]|(?:^|[^a-z])x(?:[^a-z]|$)/i;
const APART = new Set(['must_separate', GROUP_SEPARATE]);

const EXTRA_COLUMNS = new Map([...MARKS.map(({ key, label }) => [label, key]), ['동명이인', 'sameName'], ['고정반', 'fixed']]);
/** 명단에서 더 읽는 열의 뜻. 학생 표시(다문화·특수반)는 그 표시의 key, 관계가 되는 열은 couple·sameName·fixed, 그 밖은 undefined. */
export function extraColumn(header) {
  const h = clean(header).replace(/\s+/g, '');
  return /남친|여친/.test(h) ? 'couple' : EXTRA_COLUMNS.get(h);
}

const YES = /^(?:[o○◯〇ㅇ●v✓✔y1]|yes|true|예|네|해당)$/i;
const NO = /^(?:[-–—.×x✕n0]|no|false|아니오|아니요|없음|해당없음)?$/i;
/** 켬/끔으로 적은 칸. 어느 쪽인지 알 수 없으면 null. */
export function readYesNo(value) {
  const v = clean(value).replace(/\s+/g, '');
  return YES.test(v) ? true : NO.test(v) ? false : null;
}

/** 그룹 시트면 { index: 머리글 줄, columns: 학생 칸, type }, 아니면 null. 시트 이름으로 종류를 알 수 없으면 type 은 null. */
export function groupSheetOf({ name, rows }) {
  const index = rows.slice(0, 15).findIndex((row) => row.filter((c) => MEMBER_HEAD.test(clean(c))).length > 1);
  if (index < 0) return null;
  const head = rows[index].map(clean);
  const first = head.findIndex((c) => MEMBER_HEAD.test(c));
  const width = Math.max(...rows.slice(index).map((r) => r.length));
  // 머리글 없이 오른쪽에 더 적은 학생도 읽고, '메모'처럼 다른 머리글이 있는 칸은 뺀다
  const columns = Array.from({ length: width - first }, (_, i) => first + i).filter((j) => !head[j] || MEMBER_HEAD.test(head[j]));
  const title = clean(name).replace(/[\s_]+/g, '');
  const apart = /떨어뜨|분리|다른반/.test(title), together = /같은반|친한친구/.test(title);
  const denied = NOT.test(title) || (together && /피[하할해함]/.test(title));
  const type = apart === together || denied ? null : apart ? 'must_separate' : 'must_together';
  return { index, columns, type };
}

/**
 * @param {{ name, prevClass, number }[]} students 명단(가져올 순서 그대로)
 * @param {{ type:'must_separate'|'must_together', cells:string[], ref }[]} groups 그룹 시트의 줄
 * @param {({ couple?, fixed?, sameName?, grade?, ref }|undefined)[]} marks 학생마다 명단 시트에 적힌 것(students 와 같은 순서)
 * @returns {{ relations:{ type, members:number[], splitAt?, classNo?, note? }[], issues }} members 는 students 의 자리 번호
 */
export function buildRelations(students, groups, marks = []) {
  const issues = [];
  const warn = (message, ref) => issues.push({ severity: 'warn', message, ...(ref && { ref }) });
  const relations = [];
  const byName = new Map();
  students.forEach((s, i) => byName.set(nameKey(s.name), [...(byName.get(nameKey(s.name)) ?? []), i]));
  const label = (i) => `${students[i].name}(${students[i].prevClass}반 ${students[i].number}번)`;
  const isApart = (a, b) => relations.some((r) => APART.has(r.type) && relationMates(r, a).includes(b));

  const seatOf = (text) => NAME_SEAT.exec(clean(text)) ?? [];
  /** 적힌 글자에 맞는 학생들. 이름만 같은 학생이 여럿이면 모두, 없으면 빈 목록. 이름 없이 숫자만 적은 것은 찾지 않는다. */
  const find = (text) => {
    const same = byName.get(nameKey(text));
    if (same) return same;
    const [, name, prev, first, sep, second, tail] = seatOf(text);
    const isSeat = prev || sep === '반' || tail === '번', isGrade = sep === '학년' || tail === '반';
    // '1-5'는 1반 5번일 수도, 1학년 5반일 수도 있다. 그 이름의 학생에게 맞는 쪽으로 읽고, 둘 다 맞으면 두 명이 되어 아래에서 알린다
    return (byName.get(nameKey(name)) ?? []).filter((i) => {
      const { prevClass, number } = students[i], grade = marks[i]?.grade;
      return (!isGrade && prevClass === Number(first) && number === Number(second))
        || (!isSeat && prevClass === Number(second) && (grade ? grade === Number(first) : isGrade));
    });
  };
  /** 한 칸 → 학생들. 여러 명을 쉼표나 띄어쓰기로 적은 칸도 읽는다. all: 이름이 같은 학생이 여럿일 때 모두 넣는가 */
  const read = (text, ref, all) => {
    const parts = find(text).length ? [clean(text)] : clean(text).replace(/\s+(?=[(（])/g, '').split(/[,，、/;\n]+/).map(clean);
    const words = parts.filter((part) => !EMPTY.test(part)).flatMap((part) => {
      const pieces = part.split(/[\s·]+/);
      return !find(part).length && pieces.every((p) => find(p).length) ? pieces : [part];
    });
    return words.flatMap((word) => {
      const hit = find(word);
      if (!hit.length) {
        warn(byName.has(nameKey(seatOf(word)[1])) ? `'${word}'에 적힌 반·번호가 명단과 달라 넣지 않았습니다.`
          : `'${word}' 학생을 명단에서 찾지 못해 넣지 않았습니다. 명단에 있는 이름과 똑같이 적었는지 확인해 주세요.`, ref);
      }
      if (hit.length < 2) return hit;
      warn(`'${word}' 학생이 ${hit.length}명이라 ${all ? '모두 넣었습니다' : '누구인지 알 수 없어 넣지 않았습니다'}. 한 명만 가리키려면 이름 뒤에 (1반 3번)처럼 이전 반과 번호를 적어 주세요.`, ref);
      return all ? hit : [];
    });
  };
  /** 서로 모두 떼어 놓기. 한 관계에 들 수 있는 인원을 넘으면 나눠 담고, 나뉜 묶음끼리는 그룹 대 그룹으로 잇는다. */
  const keepApart = (ids) => {
    const max = Math.min(RELATION_LIMITS.mustMax, RELATION_LIMITS.groupMax);
    const parts = Array.from({ length: Math.ceil(ids.length / max) }, (_, i) => ids.slice(i * max, (i + 1) * max));
    parts.forEach((a, i) => {
      if (a.length > 1) relations.push({ type: 'must_separate', members: a });
      for (const b of parts.slice(i + 1)) relations.push({ type: GROUP_SEPARATE, members: [...a, ...b], splitAt: a.length });
    });
  };
  /** 모두 같은 반. 인원을 넘으면 첫 학생을 고리로 이어 담는다. */
  const keepTogether = (ids) => {
    const max = RELATION_LIMITS.mustMax - 1;
    for (let i = 1; i < ids.length; i += max) relations.push({ type: 'must_together', members: [ids[0], ...ids.slice(i, i + max)] });
  };

  const gathered = [];
  for (const { type, cells, ref } of groups) {
    const written = cells.filter((c) => !EMPTY.test(clean(c)));
    if (!written.length) continue;
    const ids = [...new Set(written.flatMap((c) => read(c, ref, type === 'must_separate')))];
    if (ids.length < 2) { warn('이 줄은 명단에서 찾은 학생이 두 명이 안 되어 관계를 만들지 않았습니다.', ref); continue; }
    if (type === 'must_together') { keepTogether(ids); gathered.push({ ids, ref }); continue; }
    keepApart(ids);
    if (ids.length > RELATION_LIMITS.mustMax) warn(`서로 모두 떨어뜨릴 학생이 ${ids.length}명입니다. 새 반이 ${ids.length}개보다 적으면 편성할 수 없습니다. 두 무리 사이만 떨어뜨리려던 것이면 이 줄을 빼고 '${RELATION_LABELS[GROUP_SEPARATE]}'으로 넣어 주세요.`, ref);
  }
  /** 두 학생을 되도록 다른 반으로. '꼭 같은 반'이기도 하면 화면에서 넣을 때처럼 함께 두지 않는다. */
  const preferApart = (type, [a, b], ref, more) => {
    if (gathered.some(({ ids }) => ids.includes(a) && ids.includes(b))) {
      warn(`${label(a)}과(와) ${label(b)}은(는) '${RELATION_LABELS.must_together}'이라 '${RELATION_LABELS[type]}' 관계는 넣지 않았습니다.`, ref);
    } else relations.push({ type, members: [a, b], ...more });
  };
  const coupled = new Set();
  marks.forEach((mark, i) => {
    for (const other of mark?.couple ? read(mark.couple, mark.ref, false) : []) {
      const key = String([i, other].sort((a, b) => a - b));
      if (other === i || coupled.has(key)) continue; // 두 학생이 서로 적었으면 한 번만
      coupled.add(key);
      preferApart('couple', [i, other], mark.ref);
    }
  });
  if (marks.some((m) => m?.sameName)) {
    for (const ids of byName.values()) for (const [i, a] of ids.entries()) for (const b of ids.slice(i + 1)) {
      if (!isApart(a, b) && !coupled.has(String([a, b]))) preferApart('prefer_separate', [a, b], marks[b]?.ref, { note: '동명이인' });
    }
  }
  marks.forEach((mark, i) => {
    if (EMPTY.test(clean(mark?.fixed))) return;
    const classNo = Number(/^(\d{1,2})\s*반?$/.exec(clean(mark.fixed))?.[1]);
    if (classNo >= 1 && classNo <= LIMITS.classMax) relations.push({ type: 'fixed', members: [i], classNo });
    else warn(`'고정 반' 칸은 새 반 번호(1~${LIMITS.classMax})로 적어 주세요. 이 학생은 고정하지 않았습니다.`, mark.ref);
  });
  for (const { ids, ref } of gathered) {
    for (const [i, a] of ids.entries()) for (const b of ids.slice(i + 1)) {
      if (isApart(a, b)) warn(`${label(a)}과(와) ${label(b)}은(는) '꼭 같은 반'이면서 '꼭 다른 반'입니다. 이대로는 편성할 수 없으니 한쪽을 지워 주세요.`, ref);
    }
  }
  return { relations, issues };
}
