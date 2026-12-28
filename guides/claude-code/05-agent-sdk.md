# Agent SDK 개요

이 프로젝트에서는 Claude Code의 에이전트 기능을 코드에서 호출하는 방법을 검토할 때 참고합니다.

- Agent SDK는 Python과 TypeScript에서 에이전트를 실행하는 라이브러리입니다.
- 도구 호출 반복을 SDK가 맡는다는 점이 API 클라이언트 SDK와 다릅니다.
- 허용할 도구와 권한은 코드에서 좁게 지정합니다.
- 훅, 서브에이전트, MCP 연결, 세션 유지를 쓸 수 있습니다.
- 파일 기반 설정을 읽는지는 SDK 옵션과 버전에 따라 확인합니다.
- 대화하며 개발할 때는 CLI, 자동화나 앱에 넣을 때는 SDK를 검토합니다.
- 인증 키는 환경 변수 등으로 주며 코드에 적지 않습니다.

공식 문서: https://code.claude.com/docs/ko/agent-sdk/overview
