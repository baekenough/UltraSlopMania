---
name: systematic-debugging
description: Use when encountering any bug, test failure, or unexpected behavior. Enforces reproduce-first, root-cause-first, failing-test-first debugging.
scope: core
version: 1.0.0
user-invocable: false
---

<!-- Order of the phases after https://github.com/tmdgusya/engineering-disciplines, text rewritten, see THIRD_PARTY_NOTICES.md -->

# Systematic Debugging

고장의 이유를 증거로 설명할 수 있을 때 비로소 코드를 고친다. 이 스킬은 그 설명에 이르는 순서와, 순서를 건너뛰지 못하게 하는 조건을 정한다.

적용 대상은 원인이 아직 드러나지 않은 모든 고장이다. 빨간 테스트, 잘못된 화면이나 데이터, 느려진 응답, 가끔만 나타나는 오류, 고쳤다고 믿었는데 되살아난 버그가 여기에 든다. 급하거나 사소해 보인다는 이유로 빠지는 경우는 없다.

## Hard Gates

하나라도 충족하지 못했으면 다음 행동은 수정이 아니라 그 조건을 채우는 일이다.

| # | 조건 | 막으려는 실수 |
|---|------|---------------|
| 1 | 고장을 원할 때 다시 일으키거나, 적어도 일어나는 순간을 볼 수 있다 | 고쳐졌는지 알 길이 없는 패치 |
| 2 | 의심하는 원인을 글로 적었다 | 이유를 모르는 채 바꾼 코드 |
| 3 | 고장을 잡아내는 검사가 있고, 지금 그 검사가 실패한다 | 조용히 되돌아오는 버그 |
| 4 | 진행 중인 실험은 하나뿐이다 | 무엇이 효과를 냈는지 모르는 결과 |
| 5 | 변경 내용에 이번 원인과 무관한 줄이 없다 | 디버깅에 섞여 든 리팩터링 |
| 6 | retry, cache, timeout을 건드린다면 오류가 사라지는 것인지 가려지는 것인지 먼저 답했다 | 에러율만 낮춘 false-fix |
| 7 | 빗나간 수정이 세 번 쌓이면 패치를 멈추고 설계를 살핀다 | 끝없는 땜질 |

## Working Record

조사하는 동안 아래 기록을 채워 나간다. 빈칸은 곧 남은 일이며, 모두 차야 종료를 말할 수 있다.

```text
Failure    : {조건}에서 {기대한 결과} 대신 {실제 결과}
Trigger    : 고장을 일으키는 명령, 입력 또는 관측 방법
Facts      : 직접 본 로그, 값, 커밋 (해석은 적지 않음)
Suspect    : 원인으로 보는 것과 그렇게 보는 근거
Guard      : 고장을 잡아내는 검사와 수정 전 실패 출력
Change     : 원인을 없애는 변경 한 건
Proof      : 수정 뒤 Trigger와 Guard를 다시 돌린 출력
```

## Workflow

### Phase 0. Blocker Triage (Pre-Debug Gate)

**Trigger**: When any external dependency, tool, or resource appears unavailable.

Before declaring a task blocked or unsolvable, exhaust this checklist:

| # | Workaround Path | Check |
|---|----------------|-------|
| 1 | Environment bypass | Can the dependency be bypassed in the current environment? |
| 2 | Alternative tool | Is there an alternative tool, library, or approach? |
| 3 | Partial solution | Can the task be partially completed without the dependency? |
| 4 | Install/configure | Can the dependency be installed or configured now? |
| 5 | Existing credentials | Are related tokens, auth files, or configs already present? |

**Rules**:
- Minimum 3 workaround paths MUST be explored before declaring "blocked"
- Each explored path must be documented with outcome
- "Session unsolvable" declarations MUST include the list of attempted workaround paths
- If a workaround is found, proceed with debugging using that workaround

**Output format**:
```
[Blocker Triage]
├── Dependency: {what is unavailable}
├── Path 1: {attempted} → {outcome}
├── Path 2: {attempted} → {outcome}
├── Path 3: {attempted} → {outcome}
└── Verdict: {proceed with workaround N | genuinely blocked — reason}
```

If verdict is "genuinely blocked", escalate to user with full triage report. Do NOT silently abandon the task.

### Phase 1. State the Failure

Failure 줄을 쓴다. 읽는 사람이 같은 장면을 떠올릴 수 있을 만큼 구체적이어야 하고, 이유에 대한 짐작은 들어가지 않는다.

```text
O  할인 쿠폰을 두 번 적용하면 결제 금액이 0원이 아니라 음수가 된다
X  쿠폰 모듈이 꼬여서 금액 계산이 이상하다
```

누구에게, 얼마나 자주 일어나는지도 함께 적는다. 이 두 가지가 Phase 2에서 고를 방법을 좌우한다.

### Phase 2. Make It Happen Again

고장을 명령 하나로 불러낼 수 있으면 가장 좋다. 이미 있는 테스트를 먼저 살피고, 없으면 새 테스트나 짧은 스크립트를 쓴다. 사용자 화면에서 발견했더라도 화면 없이 부를 수 있는 함수나 엔드포인트에서 같은 결과가 나오면 그쪽을 쓴다. 빠르고 흔들림이 적다.

불러낼 수 없을 때는 고장이 스스로 흔적을 남기게 한다.

- 발생 시각, 입력, 동시에 돌던 작업을 로그에 남긴다.
- 고장 나는 환경과 멀쩡한 환경의 버전, 설정, 데이터를 나란히 놓고 다른 점을 지워 나간다.
- 입력을 절반씩 덜어 내며 고장이 유지되는 최소 조건을 찾는다.

흔적이 모이기 전에는 Phase 3 이후로 가지 않는다.

### Phase 3. Gather Evidence

Facts 줄에는 눈으로 확인한 것만 들어간다. 스택트레이스는 첫 줄이 아니라 끝까지 읽고, 마지막으로 정상이던 시점과 지금 사이에 바뀐 커밋과 설정을 추린다.

요청이 여러 부품을 지나가면 부품 사이마다 값을 찍어 본다. 값이 멀쩡한 마지막 지점과 처음 어긋난 지점 사이가 조사할 구간이다. 이 구간이 정해지지 않았다면 증거가 더 필요하다.

### Phase 4. Isolate Root Cause

어긋난 구간에서 가장 그럴듯한 설명 하나를 골라 Suspect 줄에 쓴다. 쓸 만한 설명은 틀렸을 때 무엇이 보일지 미리 말해 준다. 그 예측을 가장 싸게 확인할 실험을 하고, 어긋나면 설명을 버린다.

"타이밍 문제 같다"처럼 어떤 결과가 나와도 맞는 말은 설명이 아니다.

예외가 터진 자리는 잘못된 값이 도착한 곳일 때가 많다. 그 값을 누가 만들었는지 호출한 쪽으로 따라 올라간다. 방법은 `root-cause-tracing.md`에 있다.

### Phase 5. Set the Guard

Trigger를 자동 검사로 옮긴다. 회귀 테스트가 기본이고, 만들 수 없는 환경에서만 스크립트나 어설션으로 대신한다. 검사를 돌려 Suspect가 예측한 이유로 실패하는지 본다. 다른 이유로 실패하면 엉뚱한 것을 잡고 있는 검사다. 이름에는 깨진 동작을 담는다.

테스트를 먼저 쓰는 방법은 `test-driven-development` 스킬을 따른다.

### Phase 6. Change One Thing

Suspect를 없애는 가장 작은 변경만 넣는다. 눈에 띈 다른 문제는 메모로 남겨 따로 다룬다. 원인을 모른 채 넣는 null 검사와 빈 catch 블록은 고장을 숨길 뿐이므로 쓰지 않는다.

효과가 없으면 변경을 걷어 낸 뒤 Facts에 새로 알게 된 것을 더하고 Phase 3이나 Phase 4로 돌아간다. 실패한 변경 위에 다음 변경을 쌓지 않는다.

### Phase 7. Prove It

Trigger와 Guard를 다시 돌리고 주변 테스트까지 통과시킨 출력을 Proof에 붙인다. 가끔 나타나던 고장이라면 이전 발생 빈도로 보아 우연히 지나갈 수 없을 만큼 여러 번 돌린다.

끝으로 한 문장을 써 본다. "이 변경은 ~해서 고장이 다시 일어날 수 없다." 문장이 완성되지 않으면 아직 증상을 다루고 있는 것이다.

## When to Stop and Rethink

| 막힌 지점 | 할 일 |
|-----------|-------|
| 고장이 다시 나타나지 않는다 | 코드는 그대로 두고 로그를 늘린다. Failure 줄이 실제 신고 내용과 맞는지 다시 읽는다 |
| 수정이 세 번 빗나갔다 | 여러 곳이 함께 쓰는 상태, 모듈 경계, 책임 배치를 의심하고 사용자와 설계를 논의한다 |
| Guard를 만들 수 없다 | 해결됐다고 보고하지 않는다. Trigger 명령과 관측 결과, 검사를 만들지 못한 이유를 넘긴다 |
| 오류가 사라졌는데 이유를 모른다 | 변경을 빼고 고장이 돌아오는지 확인한 뒤 Phase 4부터 다시 한다 |

확인보다 수정이 먼저 떠오르거나, 검사를 뒤로 미루고 싶거나, 두 군데를 한꺼번에 바꾸려 한다면 이 표로 돌아온다.

## Reference Materials

This skill includes reference documents for specific debugging techniques:

- `root-cause-tracing.md` — Tracing bugs back through call chains to the original trigger
- `defense-in-depth.md` — Adding validation at every layer to make bugs structurally impossible
- `condition-based-waiting.md` — Replacing arbitrary delays with condition-based polling
- `find-polluter.sh` — Bisection script for finding test pollution sources
- `condition-based-waiting-example.ts` — Complete implementation of condition-based waiting utilities

## Extended Phases

장애 분석 및 운영 디버깅을 위한 확장 절차. 기본 Phase 1-7과 함께 사용한다.

- `phases/timeline-correlation.md` — 배포/설정 변경 타임라인과 장애 시점 상관관계 추적
- `phases/retry-cache-timeout-audit.md` — retry/cache/timeout false-fix 안티패턴 체크리스트 (Hard Gate #6 구현)
- `phases/amplification-detection.md` — retry storm 및 error cascading 시그널 탐지
- `phases/fault-injection.md` — 가설 검증을 위한 의도적 장애 주입 절차

### 사용 가이드

| 상황 | 참조 |
|------|------|
| "언제부터 깨졌는가?" | `phases/timeline-correlation.md` |
| "retry/timeout 늘리면 되지 않나?" | `phases/retry-cache-timeout-audit.md` |
| 에러가 여러 서비스로 퍼졌다 | `phases/amplification-detection.md` |
| 가설은 있지만 재현이 안 된다 | `phases/fault-injection.md` |
