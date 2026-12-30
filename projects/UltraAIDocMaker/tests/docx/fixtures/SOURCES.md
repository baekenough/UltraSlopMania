# HWPX fixtures for DOCX conversion

## Statutory forms

The National Law Information Center (국가법령정보센터) publishes the source
annexes as HWP files. We used rhwp to convert the four `licbyl-*` forms
to HWPX and checked that the unfilled text matched the published originals.
We also converted the HWP seal register to HWPX for `e.hwpx`.
See the [empty forms and licence note](../../forms/fixtures/SOURCES.md).

We filled `a.hwpx`, `b.hwpx`, `d.hwpx` and `e.hwpx` with fictional names
for testing. These examples retain the results of filling the forms,
including changes to some printed labels. The boundary survey is unfilled.
Dates refer to the printed revisions. Issuers are the current authorities.

| Fixture | Empty form | Issuer | Rule and annex | Printed subject | Form date | Official source | Fictional entries |
| --- | --- | --- | --- | --- | --- | --- | --- |
| [a.hwpx](a.hwpx) | [licbyl-18269889.hwpx](../../forms/fixtures/licbyl-18269889.hwpx) | 소방청 | 위험물안전관리법 시행규칙 별지 제29호의2 | 위험물 제조소등 사용 중지·재개 신고서 | 2026-07-01 | [HWP](https://www.law.go.kr/LSW/flDownload.do?flSeq=172229763) · [Annex](https://www.law.go.kr/LSW/lsBylInfoPLinkR.do?bylSeq=18664015&lsiSeq=287841) | 김가온, 가온시 |
| [b.hwpx](b.hwpx) | [licbyl-18380135.hwpx](../../forms/fixtures/licbyl-18380135.hwpx) | 국토교통부 | 시설물의 안전 및 유지관리에 관한 특별법 시행규칙 별지 제6호의2 | 책임기술자ㆍ참여기술자 등록(변경) 신청서 | 2021-08-27 | [HWP](https://www.law.go.kr/LSW/flDownload.do?flSeq=168183575) · [Annex](https://www.law.go.kr/LSW/lsBylInfoPLinkR.do?bylSeq=18380351&lsiSeq=288721) | 이해든, 가온시 |
| [d.hwpx](d.hwpx) | [licbyl-18201177.hwpx](../../forms/fixtures/licbyl-18201177.hwpx) | 기후에너지환경부 | 물환경보전법 시행규칙 별지 제18호 | 폐수배출시설 및 수질오염방지시설 운영일지 | 2024-11-07 | [HWP](https://www.law.go.kr/LSW/flDownload.do?flSeq=165919379) · [Annex](https://www.law.go.kr/LSW/lsBylInfoPLinkR.do?bylSeq=18203409&lsiSeq=287423) | 김가온, 이해든 |
| [e.hwpx](e.hwpx) | [rule_form07.hwp](../../forms/fixtures/rule_form07.hwp) | 행정안전부 | 행정업무의 운영 및 혁신에 관한 규정 시행규칙 별지 제7호 | 관인대장 | 2021-09-07 | [HWP](https://www.law.go.kr/LSW/flDownload.do?flSeq=133697059) | 박다온, 가온시장의 인 |
| [licbyl-18010101.hwpx](licbyl-18010101.hwpx) | [licbyl-18010101.hwpx](../../forms/fixtures/licbyl-18010101.hwpx) | 행정안전부 | 행정구역 조정업무 처리에 관한 규칙 별지 제1호 | 경계변경 대상지역 실태조사서 | 2022-01-13 | [HWP](https://www.law.go.kr/LSW/flDownload.do?flSeq=162363683) · [Annex](https://www.law.go.kr/LSW/lsBylInfoPLinkR.do?bylSeq=18010321&lsiSeq=284565) | Unfilled |

The heading in `e.hwpx` retains the earlier rule title 행정 효율과 협업 촉진에 관한 규정 시행규칙.
The section XML in `licbyl-18010101.hwpx` matches the empty HWPX form.

## Project examples

We generated these documents for the fictional municipality 가온시.
All eight fixtures omit previews. The examples use `000-0000-0000` for phone numbers.

| Fixture | Document and printed title |
| --- | --- |
| [notice.hwpx](notice.hwpx) | 공고문, 2027년 청년 주거비 지원 대상자 모집 공고 |
| [report.hwpx](report.hwpx) | 보고서, 작은도서관 야간 운영 시범사업 결과 보고 |
| [sihaeng.hwpx](sihaeng.hwpx) | 시행문, 2027년 상반기 공공시설 안전점검 협조 요청 |
