# 수업 참여 보드

패들렛식 담벼락과 멘티미터식 워드클라우드, 투표, 질문 받기를 한곳에 모은 수업용 앱입니다.
화면에 보이는 글은 활동이 끝나면 사라지고, 누가 무엇을 썼는지는 교사만 볼 수 있는 기록으로 남습니다.

- 학생: `/`
- 교사: `/teacher`
- 발표 화면(TV): `/board`

## 구성
- Vercel: 정적 화면 (`index.html`, `teacher.html`, `board.html`, `assets/`)
- Supabase: 데이터베이스, 구글 로그인, 실시간 갱신 (`supabase/schema.sql`)

## 관리
- 교사 추가: Supabase SQL 편집기에서 `insert into board_teachers (email) values ('계정@sp.cnehs.kr');`
- 금칙어 추가: `insert into board_banned (word) values ('단어');`
- 기록: 교사 화면의 "엑셀 파일 받기"
