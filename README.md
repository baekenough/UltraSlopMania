<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/hero-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="./assets/readme/hero-light.svg">
    <img src="./assets/readme/hero-light.svg" width="100%" alt="UltraSlopMania 로고 옆에서 형광 잉크를 흘리는 프린터가 눈이 세 개인 웃는 얼굴을 인쇄합니다.">
  </picture>
</p>

**세 번째 눈은 일부러 그렸습니다.**<br>
UltraSlopMania는 AI가 마구 찍어 낸 결과물에서 쓸 만한 구석을 찾는 작은 실험들의 모음입니다.

> [!IMPORTANT]
> LLM이나 코딩 에이전트로 이 저장소를 살펴보실 때는 에이전트가 [FOR-AGENT.md](./FOR-AGENT.md)를 먼저 읽도록 해 주십시오.

## 프로젝트

<table>
<tr>
<td width="100%">

<img src="./assets/readme/ultra-ai-slide.svg" width="100%" alt="프로젝트 01의 구상도에서 주제 한 줄이 슬라이드 여러 장을 거쳐 HTML 파일 하나로 이어집니다.">

### 01 [UltraAISlide](./projects/UltraAISlide/)

Claude Desktop과 Codex Desktop에서 주제 한 줄로 발표 자료를 만드는 스킬입니다.

[소개 페이지](https://baekenough.github.io/UltraSlopMania/UltraAISlide/)

- **로컬 웹 화면**에서 AI 작업자들이 슬라이드를 동시에 그리는 과정을 실시간으로 볼 수 있습니다.
- **Claude Desktop과 Codex Desktop**에서 쓰는 스킬로 만들었으며, 두 앱에서 직접 시험하지는 않았습니다.
- **HTML 파일 하나**에 CSS, JS, 글꼴이 모두 들어 있어 인터넷 없이 발표할 수 있습니다.
- **PPTX와 PDF**로도 내보낼 수 있습니다.

</td>
</tr>
</table>

## 프로젝트 구조

`projects/` 아래에 프로젝트마다 폴더를 하나씩 두고 서로 파일을 공유하지 않습니다.
예를 들어 UltraAISlide의 [인터페이스 명세](./projects/UltraAISlide/docs/CONTRACT.md)는 프로젝트 안의 `docs/`에 있습니다.

```text
site/                 GitHub Pages 시작 페이지
projects/
└── UltraAISlide/
    ├── README.md     사용 안내
    ├── install.mjs   설치 도구
    ├── docs/         설계 문서와 품질 기준
    ├── site/         소개 페이지
    ├── skills/       스킬 본체
    ├── tests/        시험 코드
    └── video/        소개 영상 원본
```

## 프로젝트 02 추가하기

1. `projects/` 아래에 새 프로젝트 폴더를 만들고 코드와 문서를 넣으십시오.
2. 01번 카드의 `<table>`을 복사해 바로 아래에 붙이고 번호를 02로 바꾸십시오.
3. 새 카드의 이름, 링크, 소개와 그림을 수정하십시오.
4. `projects/<이름>/site/index.html`을 만들고 그 페이지의 `social-preview.png`와 og 태그를 넣으십시오.
   `main`에 push하면 `https://baekenough.github.io/UltraSlopMania/<이름>/`에 자동으로 게시됩니다.
5. 시작 페이지인 `site/index.html`에 새 프로젝트 카드를 추가하십시오.

## 라이선스

이 저장소는 [MIT 라이선스](./LICENSE)를 따릅니다.
타사 구성 요소는 제외이며 각자의 라이선스를 따릅니다.
자세한 내용은 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)에 있습니다.
