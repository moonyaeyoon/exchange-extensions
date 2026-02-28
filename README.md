# USD/KRW Selection Converter (Plasmo)

웹페이지에서 텍스트를 드래그했을 때 아래 형식을 자동으로 인식해 원화 환산 툴팁을 띄우는 크롬 확장입니다.

- `1.64m`
- `164million`
- `2.3b`
- `2billion`
- `146만달러`
- `200만 달러`
- `2000만달러`
- `3억달러`
- `$1.2M`
- `$2.5B`
- `120k`
- `120 thousand`
- `USD 1.2M`
- `1.2 million dollars`

## 실행

```bash
npm install
npm run build
```

그 다음 크롬에서 `chrome://extensions`로 이동해서:

1. 개발자 모드 켜기
2. `Load unpacked` 클릭
3. 프로젝트의 `build/chrome-mv3-prod` 폴더 선택 (`manifest.json`이 이 폴더에 생성됨)

개발 모드로 쓰려면 `npm run dev` 실행 후 `build/chrome-mv3-dev`를 로드하면 됩니다.

## 동작 방식

- `content.ts`
  - 선택 텍스트를 읽고 금액 패턴 파싱
  - 선택 영역 근처에 툴팁 렌더링
- `background.ts`
  - `open.er-api.com`에서 USD→KRW 환율 조회
  - 10분 캐시

## 참고

- 현재는 요청하신 패턴(`k/thousand`, `m/million`, `b/billion`, `만달러`, `억달러`, `$1.2M`, `USD 1.2M`, `1.2 million dollars`) 중심으로 처리합니다.
- `k/thousand`은 USD 천 단위, `m/million`은 USD 백만 단위, `b/billion`은 USD 십억 단위로 해석합니다.
