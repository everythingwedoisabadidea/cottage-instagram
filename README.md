# 가상 인스타그램 (피드 + 프로필)

피드와 프로필만 작동하는 가상 인스타그램 페이지입니다. DM, 검색, 릴스, 알림 아이콘은 보이기만 하고 눌러도 반응하지 않습니다. 화면은 모두 영어로 되어 있습니다.

## 주소

- **공유용:** 사이트 주소 그대로 접속합니다. 편집 버튼은 보이지 않습니다.
- **관리자 편집:** 사이트 주소 끝에 `/?edit`를 붙여 접속한 뒤, 관리자 비밀번호로 로그인합니다.

## 관리자 비밀번호 설정 (최초 1회)

로그인과 저장은 Cloudflare 서버 기능(`functions/api`)이 처리합니다. GitHub 토큰은 Cloudflare 안에만 보관되고 브라우저로는 전달되지 않습니다.

1. **GitHub 토큰 만들기:** GitHub에서 **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**을 누릅니다.
   - Repository access: **Only select repositories** → `cottage-instagram`
   - Permissions → Repository permissions → **Contents: Read and write**
   - 만든 토큰을 복사합니다. 다른 곳에 붙여 넣지 마세요.
2. **Cloudflare에 등록:** Cloudflare 대시보드 → **Workers & Pages** → 이 사이트 프로젝트 → **Settings → Variables and Secrets**에서 아래 두 개를 **Secret** 타입으로 추가합니다. Production 환경에 추가해야 합니다.
   - `ADMIN_PASSWORD` = 로그인할 때 쓸 비밀번호 (길게, 예: `maple-cottage-blue-2026`)
   - `GITHUB_TOKEN` = 1번에서 만든 토큰
3. **다시 배포:** 프로젝트의 **Deployments** 탭에서 최신 배포의 **⋯ → Retry deployment**를 누르거나, 저장소에 아무 커밋이나 하나 올립니다. 변수는 새 배포부터 적용됩니다.

- 로그인하면 이 기기에서 30일 동안 유지됩니다. "Keep me signed in"을 끄면 브라우저를 닫을 때 로그아웃됩니다. 시크릿 창은 닫으면 로그아웃되니 비밀번호만 다시 입력하면 됩니다.
- 비밀번호를 바꾸려면 Cloudflare에서 `ADMIN_PASSWORD`를 바꾸고 다시 배포하세요. 기존 로그인은 모두 풀립니다.
- Cloudflare Pages 프로젝트가 **GitHub 저장소와 연결된 방식**이어야 서버 기능이 함께 배포됩니다. 파일을 직접 업로드하는 방식이라면 **Create → Pages → Connect to Git**으로 이 저장소를 연결한 프로젝트를 새로 만드세요.

## 저장 방식

- 편집 창에서 **Save**를 누르면 GitHub 저장소에 바로 커밋됩니다. 그래서 어느 브라우저에서든, 시크릿 창에서든 편집 내용이 유지됩니다.
- 툴바에 `✓ Saved`가 보이면 저장된 것입니다. 실패하면 `⚠ Not saved · Retry`가 나오니 눌러서 다시 시도하세요.
- 방문자 화면은 저장소의 최신 `data.json`을 바로 읽어서 보통 1분 안에 반영됩니다. 새로 올린 사진도 Cloudflare 배포가 끝나기 전까지는 GitHub에서 대신 불러옵니다.
- 저장할 때마다 커밋이 1개씩 생기고, Cloudflare Pages가 GitHub와 연결되어 있다면 배포도 1번씩 일어납니다. 무료 요금제는 한 달 배포 횟수에 제한이 있으니, 여러 군데를 고칠 때는 편집 창 하나에서 한꺼번에 고친 뒤 Save하는 게 좋습니다.

## 사진

- 업로드한 사진은 자동으로 **WebP**로 변환되고 크기가 줄어든 뒤 저장소의 `images/` 폴더에 파일로 저장됩니다. 그래서 `data.json`이 가벼워지고 로딩이 빨라집니다.
- 브라우저가 WebP 변환을 지원하지 않으면 JPG로 저장됩니다.
- 예전 방식으로 `data.json` 안에 들어가 있던 사진도 다음 저장 때 WebP 파일로 자동으로 옮겨집니다.
- 사진을 추가하면 **Adjust crop** 창이 열립니다. 끌어서 위치를 옮기고, 슬라이더나 두 손가락으로 확대하세요. 나중에 사진을 누르거나 ✂ 버튼으로 다시 조정할 수 있습니다.

## 툴바 기능

| 버튼 | 기능 |
|---|---|
| ＋ New post | 게시물 올리기 (작성자, 사진, 내용, 위치, 날짜, 반응 수, 댓글) |
| (게시물 편집) Media type | **Photo / Video** 선택. Video는 첫 사진을 영상 화면으로 쓰고, 영상 길이·조회수·오디오 이름을 정할 수 있음. **Show in Reels**를 켜면 릴스 화면과 프로필 릴스 탭에 나옴 (9:16) |
| 📢 Add ad | 피드 중간에 "Sponsored" 가짜 광고 넣기 |
| 👤 Profile & settings | 프로필, 하이라이트, 로고 글자, 다크 테마 |
| 👁 Preview | 방문자에게 보이는 화면으로 보기 |
| ⬇ Export / ⬆ Import | `data.json` 백업 받기 / 백업 불러오기 (불러오면 바로 저장됨) |
| ↻ Reload | 저장소의 최신 내용 다시 불러오기 |
| Sign out | 로그아웃 |

## 다른 저장소로 옮길 때

`app.js` 맨 위의 `REPO` 값(owner, repo, branch)을 새 저장소에 맞게 바꾸면 됩니다.
