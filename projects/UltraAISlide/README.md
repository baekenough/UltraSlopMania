# UltraAISlide

주제 한 줄로 발표 자료를 만드는 스킬입니다.
Claude Desktop과 Codex Desktop에서 쓸 수 있도록 개발하고 있습니다.
로컬 세션에서 요청하면 여러 AI 작업자가 슬라이드를 나누어 작성합니다.
작성 과정은 웹 화면에서 볼 수 있습니다.
결과물은 CSS, JS, 글꼴을 모두 담은 HTML 파일 하나입니다.
인터넷이 없는 PC에서도 이 파일만 열어 발표할 수 있습니다.
Chromium, Google Chrome, WebKit에서 네트워크 요청이 한 건도 없는 것을 확인했습니다.

> [!IMPORTANT]
> 개발 중이며 아직 출시하지 않았습니다.
> 아래 사용법의 전체 과정은 두 앱에서 아직 확인하지 않았습니다.

## 준비물

- Node.js 20 이상이 필요합니다.
- `npm install`은 필요하지 않습니다.
- 실시간 화면에서 AI 작업자를 쓰려면 Claude 또는 Codex 명령줄 도구에 로그인되어 있어야 합니다.
- 로그인된 도구가 없으면 채팅에서 원고를 작성해 보내는 방식으로 진행할 수 있습니다.

## 설치

이 폴더에서 아래 명령을 실행하십시오.
먼저 `--dry-run`을 붙이면 아무것도 바꾸지 않고 할 일만 보여 줍니다.

```sh
node install.mjs --target all --dry-run
node install.mjs --target all
```

| 하고 싶은 일 | 명령 |
|---|---|
| Claude Desktop 코드 탭에만 설치 | `node install.mjs --target claude` |
| Codex Desktop에만 설치 | `node install.mjs --target codex` |
| 한 프로젝트에만 설치 | `node install.mjs --target all --scope project --project "/Users/me/my-project"` |
| 링크 대신 파일 복사 | `node install.mjs --target all --mode copy` |
| 업로드용 ZIP 만들기 | `node install.mjs --zip ultra-ai-slide.zip` |
| 내 계정에서 제거 | `node install.mjs --target all --uninstall` |
| 한 프로젝트에서 제거 | `node install.mjs --target all --scope project --project "/Users/me/my-project" --uninstall` |

기본 방식은 링크이므로 이 폴더를 옮기거나 지우면 스킬도 동작하지 않습니다.
폴더를 옮길 계획이면 `--mode copy`로 설치하십시오.
설치 위치는 Claude가 `.claude/skills/ultra-ai-slide`, Codex가 `.agents/skills/ultra-ai-slide`입니다.
설치 도구는 자신이 설치하지 않은 폴더나 설치 뒤에 바뀐 복사본을 덮어쓰거나 지우지 않습니다.
복사본에 `.DS_Store` 같은 파일이 생겨도 멈추고 그 이름을 알려 주므로, 해당 파일을 지운 뒤 다시 실행하십시오.
이 스킬 폴더를 직접 가리키는 링크는 손으로 만든 것이라도 설치 도구가 만든 링크로 봅니다.
프로젝트에만 설치할 때 `.claude/skills`나 `.agents/skills`가 다른 위치로 연결되어 있으면 설치와 제거를 모두 거부합니다.
두 폴더 중 하나가 같은 프로젝트의 다른 하나로 연결된 경우에는 한 번만 설치합니다.
설치하기 전이나 복사한 직후에 작은 발표 자료를 만들어 스킬이 동작하는지 확인합니다.
중간에 실패하면 변경을 되돌리고, 되돌리지 못한 항목이 있으면 경로를 알려 줍니다.
모든 변경이 끝난 뒤 이전 파일을 지우지 못하면 설치 결과는 그대로 두고 남은 폴더의 경로를 알려 줍니다.
설치 도구는 실행하는 동안 다른 프로그램이 스킬 폴더를 바꾸지 않는다고 가정합니다.

## 앱별 사용법

설치한 뒤 채팅에 평소처럼 요청하십시오.

```text
사내 경비 정산 방법을 바꾸자는 발표 자료를 10장으로 만들어 줘
```

### Claude Desktop 코드 탭

내 컴퓨터에서 실행하는 로컬 세션에서 쓰십시오.
에이전트가 미리보기 서버를 등록해도 되는지 묻고, 허락하면 프로젝트의 `.claude/launch.json`에 항목을 추가합니다.
이 항목에는 내 컴퓨터의 절대 경로가 들어가므로 저장소에 커밋하지 않는 편이 좋습니다.

### Claude Desktop 채팅과 Cowork

`--zip`으로 만든 파일을 Claude의 스킬 설정에 업로드하십시오.
이 환경은 원격에서 실행되어 실시간 화면을 볼 수 없습니다.
대신 완성된 HTML 파일을 받습니다.

### Codex Desktop

로컬 프로젝트나 로컬 워크트리에서 쓰십시오.
기본 샌드박스는 로컬 서버 실행을 막을 것으로 예상하며, 이때 에이전트가 해당 명령의 승인을 요청합니다.
승인하지 않아도 서버 없이 HTML 파일을 만들 수 있습니다.

## 발표하기

HTML 파일을 브라우저에서 열고 `F`를 눌러 전체 화면으로 바꾸십시오.

| 키 | 동작 |
|---|---|
| `→`, `↓`, `Space`, `PageDown`, `Enter` | 다음 단계, 단계가 끝나면 다음 슬라이드 |
| `←`, `↑`, `Shift+Space`, `PageUp`, `Backspace` | 이전 단계 |
| `Shift+→`, `Shift+←` | 단계를 건너뛰고 다음 또는 이전 슬라이드 |
| `Home`, `End` | 처음 또는 마지막 슬라이드 |
| 숫자 입력 후 `Enter` | 해당 번호의 슬라이드 |
| `O`, `G` | 전체 슬라이드 보기 |
| `P` | 메모와 타이머가 있는 발표자 창 |
| `B`, `.` | 검은 화면 켜기와 끄기 |
| `F` | 전체 화면 켜기와 끄기 |
| `?`, `H` | 키 도움말 |
| `Esc` | 전체 보기, 도움말, 검은 화면 닫기 |

발표자 창이 열리지 않으면 브라우저에서 이 파일의 팝업을 허용하십시오.
PDF가 필요하면 주소 끝에 `#print`를 붙여 열고 인쇄 창에서 PDF로 저장하십시오.

## 제한

- 웹 화면에서는 한 번에 3장부터 20장까지 만들 수 있습니다.
- 에이전트가 직접 원고를 쓰는 방식에서는 1장이나 2장도 만들 수 있습니다.
- 신뢰할 수 없는 사용자 계정이 있는 공용 컴퓨터에서는 로컬 서버를 켜지 말고 서버 없이 HTML 파일을 만드는 `build`를 사용하십시오.
- 서버가 켜져 있는 동안 같은 컴퓨터의 다른 계정이 슬라이드를 보거나 바꾸고, 사용자의 Claude 또는 Codex 사용량을 쓸 수 있습니다.
- PPTX는 보조 결과물이며 맑은 고딕을 사용하므로 HTML과 모양이 다를 수 있습니다.
- 생성한 발표 자료의 문장 품질과 첫 글자가 보이기까지 걸리는 시간은 아직 [품질 기준](./docs/QUALITY.md)에 미치지 못합니다.
- Claude Desktop, Codex Desktop, Windows, PowerPoint에서는 아직 손으로 시험하지 않았습니다.
- Codex Desktop의 로그인을 로컬 서버에서 그대로 쓸 수 있는지 아직 확인하지 않았습니다.
- 파일을 직접 열었을 때 발표자 창이 Chrome, Edge, Safari에서 연동되는지 아직 확인하지 않았습니다.
- AI가 쓴 내용이므로 발표하기 전에 숫자와 사실을 직접 확인하십시오.

## 문서

- [스킬 지침](./skills/ultra-ai-slide/SKILL.md)
- [슬라이드 내용 형식](./skills/ultra-ai-slide/references/spec-format.md)
- [인터페이스 명세](./docs/CONTRACT.md)
- [품질 기준](./docs/QUALITY.md)

## 라이선스

이 프로젝트의 라이선스는 아직 정하지 않았습니다.
