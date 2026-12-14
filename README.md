# 송년회 투표 (votemvp)

휴대폰으로 QR코드를 찍어 사진 4장 중 하나에 투표하는 웹사이트입니다.
외부 패키지 없이 Node.js(18 이상)만 있으면 돌아갑니다.

| 주소 | 용도 |
|---|---|
| `/` | 참가자 투표 화면 (이름 입력 → 사진 선택 → 투표, 🔍로 사진 확대) |
| `/admin` | 관리자 화면 (비밀번호 필요): 실시간 순위, 투표자 목록, 마감/다시 열기, 개별 삭제, 전체 초기화 |
| `/qr` | 프로젝터에 띄울 QR코드 화면 |

## 사진·질문 바꾸기

1. `public/images/` 폴더에 사진을 올립니다. (예: `1.jpg`, `2.jpg`, `3.jpg`, `4.jpg`)
2. `poll.json`에서 제목, 질문, 보기 이름, 사진 경로를 고칩니다.

```json
{ "id": "1", "label": "1팀 · 미혼 앤 기혼", "image": "/images/team1.webp" }
```

GitHub 웹에서 파일을 고치고 저장(Commit)하면 Render가 자동으로 다시 배포합니다.
**다시 배포되면 투표 기록이 초기화되니, 행사 중에는 파일을 고치지 마세요.**

## Render 배포

1. https://dashboard.render.com 에서 **New → Blueprint** 를 누릅니다.
2. `votemvp` 저장소를 고릅니다. (`render.yaml` 설정을 자동으로 읽습니다)
3. `ADMIN_PASSWORD` 값을 입력하라고 나오면 관리자 비밀번호를 정해서 넣습니다.
4. **Apply** 를 누르고 몇 분 기다리면 `https://votemvp-xxxx.onrender.com` 같은 주소가 생깁니다.

Blueprint 대신 **New → Web Service** 로 만들 경우:
Build Command는 비워 두거나 `echo ok`, Start Command는 `npm start`, Environment에 `ADMIN_PASSWORD`를 추가하세요.

## 주의사항 (Render 무료 요금제)

- 15분 동안 아무도 접속하지 않으면 서버가 잠들고, **이때 투표 기록이 사라집니다.**
  행사 시작 직전에 `/admin`을 열어 두세요. 관리자 화면이 3초마다 서버에 접속하므로 켜 두는 동안은 잠들지 않습니다.
- 잠든 서버는 처음 접속할 때 깨어나는 데 30초~1분 걸립니다.
- 결과는 행사가 끝나면 바로 관리자 화면을 캡처해 두세요.

## 내 컴퓨터에서 실행

```bash
ADMIN_PASSWORD=원하는비번 npm start
# http://localhost:3000
```

`ADMIN_PASSWORD`를 정하지 않으면 기본 비밀번호는 `admin1234`입니다.
