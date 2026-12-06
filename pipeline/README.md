# 시황 파이프라인

하루 치 시황을 받아 `data/briefs/YYYY-MM-DD/`에 차트 4장, `post.md`, `data.json`을 씁니다. 웹 앱이 이 스크립트를 장마감 스케줄과 관리자 재생성에서 호출합니다. 숫자 로직은 여기에만 있습니다.

```bash
python3 -m venv .venv
.venv/bin/pip install -r pipeline/requirements.txt
PYTHON_BIN=.venv/bin/python ./pipeline/run.sh 2026-11-27
```

`--date`를 생략하면 한국시간 오늘 이전의 최근 코스피 거래일을 고릅니다. 그 날짜에 코스피 종가가 없으면 종료 코드 2를 반환하고, 시세는 쓰지 않습니다.

차트 한글은 Noto Sans CJK KR(`fonts-noto-cjk`)을 씁니다. 패키지가 없으면 WenQuanYi Micro Hei로 넘어갑니다.

## 글 구성 (휴대폰에서 읽기 쉬운 형식)

`post.md`는 짧은 문장·글머리표로 쓰고, 굵은 글씨는 핵심 숫자에만 씁니다. 순서는 핵심 요약 3줄 → 마감 성적(카드) → 코스피·코스닥 → 삼성전자·SK하이닉스 → 미국·환율·금리 → 금리·물가 → 다음 체크포인트(BLS 일정, 한국시간 병기) → 면책·출처입니다. 등락은 ▲(상승, 빨강)·▼(하락, 파랑)로 적습니다. 새 숫자나 해석은 만들지 않고 이미 받은 시세·FRED·BLS 값만 다시 배치합니다.

`data.json`에는 `summary`(굵은 표시 없는 3줄)와 `summaryMarkdown`(굵은 표시 있는 3줄)이 함께 들어 있고, 앱의 `/me` 홈이 이를 씁니다.

차트 PNG는 폭 1080px, 글자 크기를 키워 휴대폰 폭(412px)으로 줄여도 읽히게 그립니다. 선은 중립색이고 빨강·파랑은 등락 표시에만 씁니다.
