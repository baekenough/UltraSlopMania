import { DocError } from '../core/types.mjs';

/** @param {import('../forms/map.mjs').Field} field */
function example(field, institution) {
  if (field.kind === 'date') return '2027. 4. 9.';
  if (field.kind === 'choice') return field.options?.[0];
  if (field.kind !== 'text') return;
  if (field.slots) return field.slots.map(() => '예시');
  if (/전화|연락처|팩스/.test(field.label)) return '000-0000-0000';
  if (/기관명|소속/.test(field.label)) return institution;
  return '예시';
}

// Use only a confirmed map. The example must not copy the request or the upload name.
function* formLines({ form, map, institution }) {
  const name = institution?.name || institution || '가온시';
  yield { t: 'doc', type: 'form', form: form.id, title: '서식 작성 예시', institution: name };
  for (const field of map.fields) {
    if (field.kind === 'body') {
      yield { t: 'para', id: 'sample', text: '도서관 운영 계획을 제출합니다.' };
      continue;
    }
    const value = example(field, name);
    if (value !== undefined) yield { t: 'value', key: field.key, value };
  }
  yield { t: 'end' };
}

/** Extend the server's built-in mock. Keep the regular writer for free documents. */
export function withMockForms(engine, env) {
  return {
    ...engine,
    async write(input, append, signal) {
      if (!input.form || !input.map) return engine.write(input, append, signal);
      if (env.UADM_MOCK_FAIL === 'write') throw new DocError('internal', '서식 작성 시험에 실패했습니다.');
      for (const row of formLines(input)) {
        signal.throwIfAborted();
        append(JSON.stringify(row) + '\n');
      }
    },
  };
}
