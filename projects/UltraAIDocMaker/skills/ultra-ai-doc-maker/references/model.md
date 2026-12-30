# Document model: the lines you write

A document is a UTF-8 file with one JSON object per line (NDJSON). You write content only. The program sets the layout, the item symbols, `붙임`, `끝.`, the page numbers and the header and footer of a letter. A line that breaks a rule is refused and listed in `refused` with its line number, a reason and the field; then no file is made.

## 1. Rules for every line

- The first line is `doc`, the last is `end`.
- Write no item symbols (`1.`, `가.`, `□`), no `붙임`, no `끝.` and no page numbers into texts. If they are there, the program removes them for some kinds of institution and lists that under `fixes`.
- Every block has its own `id` of letters, digits and hyphens, for example `b1`.
- There are no other fields than the ones below. Unknown fields are refused.
- **Never write a field for 결재, 서명, 관인, 등록번호, 시행번호, 시행일, 접수번호, 접수일 or 기관코드.** Such a line is refused with `human-only`. The number of another document that the user cites is a normal fact and belongs into the text.
- Limits: 16 KB per line, 4,000 characters per text, 400 blocks, 20 attachments, tables with 60 columns and 500 rows.

## 2. The lines

| Line | Fields | Notes |
|---|---|---|
| `doc` | `type`, `title`, `institution`, `kind`, `form` | `form` only with `"type":"form"`, and then required |
| `head` | `to` (list), `via` | letter and internal only |
| `heading` | `id`, `level` 1 or 2, `text` | |
| `item` | `id`, `level` 1 to 8, `text` | never skip a level |
| `para`, `note` | `id`, `text` | `note` gets the mark ※ |
| `table` | `id`, `caption`, `head`, `rows`, `align` | every row has as many cells as `head`; `align` is `left`, `center` or `right` per column; `caption` and `align` may be left out |
| `rows` | `id` of a table, `rows` | adds rows to a table that does not fit into one line |
| `attach` | `title`, `count`, `unit` | for example `안전점검 계획`, `1`, `부`; all three are required. If the user names no number, write `1`, `부` and say so at the hand-over |
| `foot` | `sender`, `zip`, `address`, `site`, `phone`, `fax`, `email`, `cooperators` (list), `disclosure` | `disclosure` is `{"level":"public","reasons":[]}`; `partial` and `closed` need the numbers 1 to 8 of 정보공개법 제9조 제1항 |
| `meta` | `summary`, `keywords` (list) | 문서요지 and 키워드; written into the file properties; required for 행정기관 and for forms |
| `info` | `date`, `dept`, `contact` | cover, 공고일 or 배포 일시, 담당 부서, 담당자 |
| `question` | `id`, `label`, `ask` | an open question, see section 4 |
| `answer` | `id`, `value` | puts the user's answer into the document, see section 4 |
| `del` | `id`, `target` | removes a block or a question, see sections 4 and 5 |
| `value` | `key`, `value` | forms only, see [forms.md](forms.md) |
| `end` | none | |

**Institution**: `"institution":"가온시","kind":"local"`. The longer form `"institution":{"name":"가온시","id":null,"kind":"local"}` says the same; use one of the two. The kind decides which rules apply:

| `kind` | For |
|---|---|
| `central` | ministries, 처, 청, 위원회 of the central government |
| `local` | 시, 도, 군, 구 |
| `education` | 교육청 |
| `military` | 국방부 and 군 |
| `election` | 선거관리위원회 |
| `court`, `constitutional`, `assembly` | 법원, 헌법재판소, 국회 |
| `public` | 공사, 공단 and other 공공기관 |
| `private` | companies, associations |

Without a kind, the program looks the name up in its list of institutions. If it is not there, findings say only that rules may apply. So find out the kind, or ask.

## 3. The document types

| `type` | Document | Printed besides the body | Items get |
|---|---|---|---|
| `letter` | 시행문 | `head`, `foot` | 1. 가. 1) 가) (1) (가) ① ㉮ |
| `internal` | 내부결재 | `head` with `"to":["내부결재"]`, `foot` without `sender` | as `letter` |
| `report`, `plan` | 보고서, 계획서 | `info`; a cover if `info.date` is there; `foot.phone` | □ ○ - ㆍ (행정안전부: Ⅰ. 1. 가. 1) 가)) |
| `announcement` | 공고문 | `info`, `foot.sender`, `foot.phone`; the 공고 number stays empty | 1. 가. 1) |
| `minutes` | 회의록 | `info`, `foot.phone` | 1. 가. 1) |
| `press` | 보도자료 | `info` (date is 배포 일시), `foot.phone`; a `heading` of level 2 is the 부제, at most two | □ ○ - |
| `form` | 별지 서식 | only what the form has places for | as the form prescribes |

- A field that a type does not print gives a finding. Leave it out.
- A letter to several addressees: one entry each in `to`. A group that the user names, `25개 자치구`, is one entry. The program prints 수신자 참조 and the list.
- Leave out contact items that the user did not give, and `disclosure` too; the program asks for them, see section 4.
- **The department in charge** has no field in a letter or an internal approval; `info` is not printed there, and `contact.dept` means the receiver. If the user wants it in the document, write an item, `담당 부서: 도서관정책과`. Otherwise say at the hand-over that it is not in the document.
- `sender` is the 발신 명의. Ask for it; never derive it from the name of the institution.
- `to`: the head of the institution, then the officer in charge in brackets, `해든군수(문화관광과장)`. A citizen: name, then postcode and address in brackets.
- In a report or a plan, `heading` of level 1 divides the text and `item` carries the statements. The reader, for example 군수님께 올릴 보고서, stands nowhere in it: there is no `head`, and `info` names only who made it, `{"t":"info","dept":"평생교육과"}`. A document that needs 결재 is an `internal`.
- Dates: `2027. 2. 1.(월)`. Times: `09:00~18:00`. If the user names the year once for the whole matter, write it with the dates that belong to it; ask only if another year is possible. Add no weekday that the user did not give.

**From the request to the text:**

- **Spoken words** become the words of this type of document, without a new fact and with the same numbers and conditions: 책 늦게 내면 못 빌려 가게 해 becomes 반납이 늦은 이용자에게는 책을 빌려주지 않음. Text that the user wants 그대로 stays.
- **Say a thing once**: not in a paragraph and again in an item, not in a heading and again in its first item. Under the heading 운영 시간 the item is `평일 09:00~18:00`, not `운영 시간: 평일 09:00~18:00`.
- **A limit that can be read in two ways** stays as the user said it, with an open question beside it: `세 권 넘게 빌리는 사람 [[q:limit]]`, asked as 세 권도 포함합니까, 네 권부터입니까? After the answer write the item anew with 이상 or 초과, and delete the token and the `question` line. A limit that is clear needs no question.
- **One style of endings in a list**: all items end in a noun or in ~함, or all in 합니다.
- **Amounts**: in `press`, `plan`, `report` and `minutes` as the user wrote them, `7억 8천만 원`, without Hangul in brackets. In `letter`, `internal` and `announcement` of an 행정기관, an amount that is paid or agreed by contract gets the Hangul once, by rule R017: `금3,600,000원(금삼백육십만원)`. The finding R017 of the group `help` is only a hint and asks for no change.

## 4. Open questions

A fact that decides the document and that the user did not give becomes an open question, never a guess. Put `[[q:<id>]]` where the fact belongs and add one `question` line. `label` names the missing fact, `ask` is the question to the user.

```json
{"t":"item","id":"b4","level":2,"text":"기한: [[q:q1]]"}
{"t":"question","id":"q1","label":"제출 기한","ask":"자료를 언제까지 받아야 합니까?"}
```

**Figures that contradict each other**, for example a total of 182 with parts that add up to 172: ask which one is right, and make the doubtful value the question, `["합계","[[q:total]]"]`. Do not print a corrected value; name the difference only in your message.

The document shows `〔확인 필요: 제출 기한〕` there and stays a draft. In a form the place stays empty. A token without a question, or a question without a token, is an error.

When the user has answered, add lines after the `question` line and before `end`, or push them to the finished document:

```json
{"t":"answer","id":"q1","value":"2027. 3. 5.(금)"}
```

- `value` is the user's answer, never empty and never your own guess. It takes the place of every `[[q:q1]]`, also in tables, header, footer and form values, and the question is gone.
- `{"t":"del","id":"q1"}` removes a question without an answer, together with its tokens. The words around them stay. If a block has the same id, add `"target":"question"` or `"target":"block"`.
- The program adds questions itself for contact items that a letter of an 행정기관 lacks: `contact.zip`, `contact.address`, `contact.phone`, `contact.fax`, `contact.email`, `contact.site`, `contact.disclosure`, and `contact.dept` for the officer in charge at the receiver. Write no `question` line and no token for them, and answer them like the others, with the id from `questions`. If the user says that the institution has no such item, the value is `없음`, but never for `contact.disclosure` and `contact.dept`.
- Refused with `question-not-found`: there is no such question. With `question-marker-missing`: its token is no longer in the text; remove the question with `del`.

## 5. Corrections

In a file, change the line and build again. For the live page, push only the changed lines and finish with `--final`:

- The same `id` replaces a block, a table or a question. `head`, `foot`, `meta`, `info` and `doc` replace only the fields they carry.
- `"after":"b2"` in a new block puts it behind `b2`.
- `{"t":"del","id":"b2"}` removes a block.
- An `attach` line adds an attachment. Attachments that are already in the document cannot be replaced by a push; push the whole document as a new one instead.

## 6. A complete letter

```ndjson
{"t":"doc","type":"letter","title":"가온시민회관 임시 휴관 알림","institution":{"name":"가온시","id":null,"kind":"local"}}
{"t":"head","to":["해든군수(문화관광과장)"],"via":""}
{"t":"item","id":"b1","level":1,"text":"가온시민회관은 전기 설비를 교체하기 위해 다음과 같이 휴관합니다."}
{"t":"item","id":"b2","level":2,"text":"기간: 2027. 2. 1.(월)~2. 12.(금)"}
{"t":"item","id":"b3","level":2,"text":"대상: 대공연장, 소공연장, 회의실 3곳"}
{"t":"item","id":"b4","level":2,"text":"교체 설비: 수전반 1대, 분전반 4대"}
{"t":"item","id":"b5","level":1,"text":"휴관 기간에 회관을 대관한 귀 기관의 행사는 아래 표와 같이 장소를 옮길 수 있습니다. 옮길 장소를 정해 2027. 1. 15.(금)까지 회신하여 주시기 바랍니다."}
{"t":"table","id":"b6","caption":"대체 장소","head":["장소","좌석","사용 가능 시간"],"rows":[["가온문화센터 강당","240석","09:00~21:00"],["가온시청 대회의실","120석","09:00~18:00"]],"align":["left","right","center"]}
{"t":"para","id":"b7","text":"대체 장소의 사용료는 가온시민회관과 같습니다."}
{"t":"attach","id":"a1","title":"대체 장소 배치도","count":1,"unit":"부"}
{"t":"attach","id":"a2","title":"장소 변경 신청서","count":1,"unit":"부"}
{"t":"foot","sender":"가온시장","zip":"00000","address":"가온시 가온로 1","site":"www.example.com","phone":"000-0000-0000","fax":"000-0000-0000","email":"office@example.com","cooperators":[],"disclosure":{"level":"public","reasons":[]}}
{"t":"meta","summary":"가온시민회관 전기 설비 교체에 따른 휴관 기간과 대체 장소 안내","keywords":["시민회관","휴관","대체 장소"]}
{"t":"end"}
```

## 7. A complete report

```ndjson
{"t":"doc","type":"report","title":"가온시립도서관 야간 운영 결과","institution":{"name":"가온시","id":null,"kind":"local"}}
{"t":"info","date":"2027. 1. 20.","dept":"도서관정책과","contact":"김하늘"}
{"t":"heading","id":"b1","level":1,"text":"운영 개요"}
{"t":"item","id":"b2","level":1,"text":"기간: 2026. 9. 1.~12. 31. 평일 81일"}
{"t":"item","id":"b3","level":1,"text":"시간: 종료 시각을 18:00에서 22:00으로 연장"}
{"t":"item","id":"b4","level":1,"text":"장소: 중앙도서관 종합자료실, 열람실"}
{"t":"heading","id":"b5","level":1,"text":"이용 현황"}
{"t":"item","id":"b6","level":1,"text":"연장 시간에 모두 9,720명이 이용했고 하루 평균은 120명임"}
{"t":"item","id":"b7","level":1,"text":"이용자는 10월에 가장 많았고 12월에 가장 적었음"}
{"t":"table","id":"b8","caption":"월별 야간 이용자","head":["월","운영일","이용자","하루 평균"],"rows":[["9월","20일","2,300명","115명"],["10월","20일","2,800명","140명"],["11월","20일","2,520명","126명"],["12월","21일","2,100명","100명"]],"align":["center","right","right","right"]}
{"t":"heading","id":"b9","level":1,"text":"문제점"}
{"t":"item","id":"b10","level":1,"text":"20:00 이후 종합자료실에 직원이 1명뿐이라 대출과 문의를 함께 처리하기 어려움"}
{"t":"item","id":"b11","level":1,"text":"열람실 난방이 20:00에 꺼져 12월에 민원 14건이 들어옴"}
{"t":"heading","id":"b12","level":1,"text":"조치 계획"}
{"t":"item","id":"b13","level":1,"text":"2027. 2. 1.부터 종합자료실 야간 직원을 2명으로 늘림"}
{"t":"item","id":"b14","level":1,"text":"열람실 난방을 22:00까지 가동함"}
{"t":"note","id":"b15","text":"이용자는 출입구 계수기로 집계함"}
{"t":"meta","summary":"중앙도서관 야간 운영 4개월의 이용 현황, 문제점과 조치 계획","keywords":["도서관","야간 운영","이용 현황"]}
{"t":"end"}
```

## 8. A complete form

`F0633` is 업무인계ㆍ인수서. Its places come from `forms show F0633`. The place of the kind `body` takes the blocks.

```ndjson
{"t":"doc","type":"form","title":"업무인계·인수서","institution":{"name":"해든군","id":null,"kind":"local"},"form":"F0633"}
{"t":"value","key":"duties","value":"공용차량 배차와 정비"}
{"t":"item","id":"b1","level":1,"text":"상반기 정기 점검: 16대 가운데 9대 완료"}
{"t":"item","id":"b2","level":1,"text":"전기차 2대 구매: 규격서 작성 중"}
{"t":"value","key":"issues","value":"승합차 1대의 제동장치 수리가 늦어 대체 차량을 임차하고 있음"}
{"t":"value","key":"pending","value":"점검하지 않은 차량 7대의 일정 확정"}
{"t":"value","key":"documents","value":"차량관리대장 1권, 정비 내역 2권 (재무과 서고 3번 선반)"}
{"t":"value","key":"assets","value":"차량 열쇠 16개, 주유 카드 4장"}
{"t":"value","key":"remarks","value":"임차 계약은 2027. 4. 30. 끝남"}
{"t":"value","key":"handoverDate","value":["2027","4","1"]}
{"t":"value","key":"outgoing","value":"재무과 주무관 김하늘"}
{"t":"value","key":"incoming","value":"재무과 주무관 이새별"}
{"t":"value","key":"witness","value":"재무과 차량관리팀장 박나루"}
{"t":"foot","disclosure":{"level":"public","reasons":[]}}
{"t":"meta","summary":"해든군 공용차량 업무의 진행 상황과 인계 물품","keywords":["업무인계","공용차량"]}
{"t":"end"}
```
