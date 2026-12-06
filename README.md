# 별 헤는 밤 — 배포 안내 (Cloudflare)

누구나 접속해서 종이별을 띄울 수 있는 사이트예요.
Cloudflare Workers(무료, 정적 파일 + 서버 기능)와 Cloudflare D1(무료 데이터베이스)을 사용해요.

## 폴더 구성

- `public/index.html`: 화면 전체 (메인 하늘 + 나만의 밤하늘)
- `public/fonts`, `public/sound`: 글꼴과 배경 음악
- `public/_headers`: 보안·캐시 설정
- `functions/api/`: 서버 기능 (별 저장, 비밀번호 확인, 관리자 기능, 번역)
- `functions/api/room/`: 나만의 밤하늘 (만들기, 별 붙이기, 지우기, 관리자)
- `worker.js`: 입구. /api/*, /n/* 는 서버 기능으로, 나머지는 public/ 화면 파일로 보냄
- `functions/n/[id].js`: 밤하늘 주소(/n/아이디). 링크 미리보기에 밤하늘 이름이 뜨게 함
- `lib/`: 서버 공통 도구
- `wrangler.toml`: Cloudflare 설정 (정적 파일 폴더, D1 연결)
- `tools/`: 로컬 시험 서버(`node tools/dev.mjs`), 예전 Upstash 백업을 D1으로 옮기는 변환기

## Cloudflare에 연결하기

1. Cloudflare 대시보드 → **Workers & Pages → Create application → From Git repository → Continue with GitHub**
2. 이 저장소를 고르고, Worker 이름은 `byeol-heneun-bam`(wrangler.toml의 name과 같게), Build command는 비우고, Deploy command는 `npx wrangler deploy` 그대로
3. 배포할 브랜치는 `cloudflare` (이사가 끝나면 main으로 합쳐도 돼요)
4. **Settings → Variables and Secrets**에 아래를 **Secret**으로 넣으세요
   - `ADMIN_PASSWORD`: 관리자 비밀번호 숫자 4자리
   - `DEEPL_API_KEY`: 번역 키 (선택)
   - 후원 링크(`DONATE_KAKAO_URL`, `DONATE_KOFI_URL`)는 wrangler.toml [vars]에 들어 있어요
   - `PIN_SALT`는 넣지 마세요. 예전 사이트도 기본값을 썼기 때문에, 바꾸면 기존 별의 지우기 비밀번호가 맞지 않게 돼요.
5. **Settings → Domains & Routes → Add → Custom domain**에서 `starry-bam.com`을 연결하세요.

## 나만의 밤하늘

- 첫 화면의 '나만의 밤하늘 만들기' → 이름·주제·기간(최대 7일)·관리자 비밀번호(영문·숫자 4자리)
- 미리보기에서 시험으로 접어 볼 수 있고(저장 안 됨), '밤하늘 열고 링크 공유하기'를 누르면 열려요
- 밤하늘 하나에 별은 최대 500개, 끝난 날로부터 7일 뒤 자동으로 사라져요
- 밤하늘 화면은 KR/EN만 고를 수 있고 쪽지 번역은 없어요
- 띠지에 `admin`을 쓰고 관리자 비밀번호를 넣은 뒤 접기 → 쪽지 지우기·주제 바꾸기
- 한 접속지에서 하루 5개, 사이트 전체 하루 300개까지 만들 수 있어요

## 알아두면 좋은 점

- **관리자 비밀번호 보안**: 관리자 비밀번호는 서버(Cloudflare 환경변수)에만 있어요. 페이지 코드를 열어봐도 보이지 않아요.
  - 한 접속지에서 8번 틀리면 30분 동안 막혀요.
  - 사이트 전체에서 1시간에 40번 틀리면 1시간 동안 모든 관리자 로그인이 막혀요.
- **별 지우기**: 별을 지울 때 쓰는 4자리 비밀번호도 서버에서만 확인해요. 별을 붙인 기기의 브라우저에서만 '지우기' 버튼이 보여요. 별 하나당 비밀번호를 5번 틀리면 그 별은 1시간 동안 지울 수 없어요.
- **도배 방지**:
  - 한 접속지(IP)에서 1분에 6개, 하루 60개까지 별을 붙일 수 있어요.
  - 사이트 전체로는 하루 3000개까지예요.
- **보안 헤더**: `public/_headers`에 다른 사이트 안에 몰래 끼워 넣기 방지, 외부 스크립트 차단 같은 보안 설정이 들어 있어요.
- **주제 날짜 기준**: '오늘'은 한국 시간 기준이에요.
- **새로고침 주기**: 하늘은 20초마다, 그리고 탭으로 돌아올 때마다 새로고침돼요.
