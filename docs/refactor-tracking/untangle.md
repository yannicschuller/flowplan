# Todo · Untangle module

Mốc kiểm kê trên main: `4931ea2d4`. Mục đã đóng ghi nhận lượt untangle toàn module. Với module đã làm một phần, commit bên cạnh là điểm tiếp tục.

## Đang làm

- [x] Screens · tách trình sửa tiêu đề record · `5c74913d6`.
- [x] Screens · tách trình sửa lịch lặp của record · Ember và Opus đã review `b9b1f0e07`. Gộp vào main tại `a70585f50`; 52 test tích hợp, typecheck, lint và i18n đạt.
- [x] App shell · tách sidebar, drawer, Ask và danh sách tài liệu vào useWorkspaceLayout tại `290bdd9f5`; Ember và Opus đã duyệt. Gộp vào main `571fe6aa4`, đạt 69 test, typecheck, lint, i18n. Phím Meta đã được kiểm tra riêng trên macOS.

## Theo module

Với mỗi mục mở, kiểm kê caller và vòng import runtime, chọn phần có thể review độc lập, giữ hành vi và cập nhật mapping upstream. Khi đã kiểm tra cả module, ghi vòng còn lại và lý do trước khi đóng.

- [x] `admin` — Ember và Opus đã duyệt `8da3ab419`. Gộp vào main tại `c58f78336`; sau khi gộp, 72 test, typecheck, lint hai file thay đổi và i18n đều đạt. Trên worktree, 104 test đạt; 2.048 tổ hợp giới hạn nhóm cho JSON đã lưu khớp từng byte.
- [x] `ai` — Ember gom map giới hạn song song cho summary và flashcards. Gộp tại `ff451e765`, 33 test AI và boundary đạt bằng runner của dự án. Đã dọn worktree và nhánh.
- [x] `api` — danh sách hàng và xuất CSV gộp tại `770e33804` sau review của Codex và Opus. 50 test sau merge, typecheck, lint và i18n đạt. Đã dọn worktree và nhánh.
- [x] `app-shell` — gộp `useCenterPage` tại `dec4356db`; 32 test, typecheck và lint đạt. Browser: 3 đạt, 1 bỏ qua trên mobile theo thiết kế. Đã dọn worktree và nhánh.
- [x] `appearance` — đã gộp một phần tại `9ed819c80`; `48e4f1741` dùng chung hàm tạo tên tệp font; CSS của 19 font và 62 tên tệp khớp bản gốc. 74 test, typecheck, lint và i18n đạt. Ember và Opus đã duyệt, gộp tại `662b33ca5`. 83 test chung trên main, typecheck, lint và i18n đạt.
- [x] `auth` — ID phiên đăng nhập gộp tại `1cfbec046`. Codex và Opus review, 55 test sau merge, typecheck, lint và i18n đạt. Đã dọn worktree, cache và nhánh.
- [x] `calendar` — Ember và Opus duyệt `ded7725f0`, gộp tại `dce89e992`. Feed iCalendar và CalDAV dùng chung bộ xuất sự kiện; giữ UID, thời điểm, quyền hiển thị và lịch lặp của từng luồng. 92 test sau khi gộp, typecheck, lint và i18n đều đạt.
- [x] `calls` — Ember và Opus duyệt `ec9eb91ad`, gộp tại `912f89ab6`. 92 test trên main, typecheck, lint và i18n đạt. Giữ thông báo từ chối theo tính năng và quyền của tác giả. Nhóm vòng phụ thuộc nội bộ gồm 15 file đã tồn tại trước thay đổi.
- [x] `capture` — Ember và Opus đã duyệt `d6b3307c6`; gộp vào main tại `f75470c1d`. Bỏ 3 kiểu trùng, JavaScript giao diện khớp từng byte. 109 test chung với journal, typecheck, lint và i18n đạt trên main.
- [x] `chat` — lượt toàn module đã gộp tại `b909084aa`.
- [x] `comments` — lượt toàn module đã gộp tại `cb3dc0fbe`.
- [x] `contacts` — lượt toàn module đã gộp tại `c8ec455ca`.
- [x] `database-model` — Ember và Opus duyệt `787e49cb3`, gộp tại `bc6eb56d4`. 100 test trên worktree, 130 test chung trên main `01ae7c889` đạt. Không có vòng runtime nội bộ; hai nhóm vòng xuyên module có từ trước giữ nguyên thành phần.
- [x] `databases` — Ember và Opus duyệt `3562eaddb`; gộp tại `03d902679`. 48 test, typecheck, lint và i18n đạt trên main. Đã dọn worktree và báo cáo tạm.
- [x] `document-model` — Ember và Opus duyệt `ed3cc23d3`, gộp tại `01ae7c889`. Đã bỏ vòng import giữa schema cột và giao diện resize; chín file còn thuộc nhóm vòng xuyên module có từ trước. 65 test trên worktree và 130 test chung trên main đạt, cùng typecheck, lint và i18n.
- [x] `documents` — Ember và Opus duyệt `bff1efa36`, gộp tại `9d22ed2bb`. 120 test chung trên main, typecheck, lint và i18n đạt. Nhóm phụ thuộc vòng lớn nhất giảm từ 315 xuống 314 file.
- [x] `drawio` — dùng chung nút thanh công cụ với Mermaid. Ember và Opus đã duyệt `b34c0ba04`; gộp tại `571d1252c`. 66 test, typecheck, lint và i18n đạt trên main.
- [x] `editor-kit` — gộp tại `acffa6a05`; kiểm tra trên main qua 5 file test, typecheck và lint. Đã dọn worktree và hai nhánh tạm.
- [x] `feature-modules` — Ember và Opus đã duyệt `1a1a501f9`. Gộp vào main tại `1bddcdd09`, 94 test sau khi gộp, typecheck, lint và i18n đạt. Ember đối chiếu 60.970 tổ hợp chính sách và 144 tổ hợp cấu hình đã lưu, không có khác biệt.
- [x] `files` — Ember và Opus duyệt `32b99b5ae`, gộp tại `901567ecc`. 57 test trên main, typecheck, lint và i18n đạt. 2.000 tổ hợp đối chiếu nhóm trùng, thứ tự và hash cho kết quả như trước.
- [x] `forms` — Ember và Opus duyệt `b075b0969`, gộp tại `4ff228abc`. 66 test sau khi gộp, typecheck, lint và i18n đạt. Hai luồng trình duyệt desktop đã đạt trên worktree. Đã kiểm tra mapping giữ đủ hai nhánh.
- [x] `home` — Ember và Opus đã duyệt `58ba30485`. Gộp vào main tại `dbf93b368`. 60 test sau khi gộp, typecheck, lint và i18n đạt. Tám tổ hợp layout đã lưu cho kết quả như trước. Chưa chạy Reset trên trình duyệt.
- [x] `i18n` — Ember và Opus đã duyệt `730791fe1`, gộp tại `63b94bad3`. 68 test sau khi gộp, typecheck, lint và i18n đạt. 24 ca đối chiếu bản dịch khớp; không có vòng import runtime cấp file đi qua module.
- [x] `import-export` — Ember và Opus duyệt `22fac47a4`, gộp vào main tại `87cdbf5fe`. 85 test trên bản gộp, typecheck, lint và i18n đạt. Bốn caller đã bỏ phụ thuộc vào trình xuất Word. Cạnh import runtime nội bộ giảm từ 176 xuống 174; còn vòng đã có giữa importers/index.ts và importers/parse-transfer.ts.
- [x] `instance` — Ember và Opus duyệt `7b55ae118`, gộp tại `0d805d993`. 49 giá trị mặc định khớp. Trên main, bộ 110 test chung với Monitoring, typecheck, lint và i18n đều đạt. Không có vòng import runtime cấp file trong module; vòng cấp module đã có từ trước.
- [x] `issues` — lượt toàn module đã gộp tại `0a816c075`.
- [x] `journal` — Ember và Opus đã duyệt `26f880a9a`; gộp tại `4d4f4acf5`. Bỏ một ngoại lệ boundary. Test xác nhận dọn nền giữ ngày trống khi PIN còn hiệu lực, kể cả sau khi người tạo mở khóa. 109 test chung với capture, typecheck, lint và i18n đạt trên main.
- [x] `marketplace` — dùng chung bảng đường dẫn cho hai nơi tạo gói. Ember và Opus xác nhận SHA-256 khớp cho 107 gói, duyệt `3cd6b0e25`. Gộp tại `1ba1f4012`; 89 test, typecheck, lint và i18n đạt trên main.
- [x] `math` — lượt toàn module đã gộp tại `cb68f40a4`.
- [x] `mcp` — 9 công cụ dùng chung kiểm tra quyền ghi. Ember và Opus duyệt `50e13a4d9`, gộp tại `a45bfc29a`. 108 test sau merge, typecheck, lint và i18n đạt. Đã dọn worktree và nhánh.
- [x] `meetings` — lượt toàn module đã gộp tại `ade03cd6f`.
- [x] `mobile` — Ember và Opus đã duyệt `c569ea22d`, gộp tại `0dc032e3f`. 122 test trên main, typecheck, lint và i18n đạt. Push nền giữ timestamp; widget gia hạn session đã ghi nhớ. Vòng phụ thuộc runtime nội bộ giảm từ 3 xuống 2; cả hai còn lại do lazy loading.
- [x] `notebooks` — Ember và Opus duyệt `63336a4bd`, gộp tại `d939061fd`. 102 test trên main, typecheck, lint và i18n đạt. Giữ thứ tự ảnh, quyền chia sẻ và phạm vi trang được chuyển. Chưa chạy luồng trình duyệt.
- [x] `notifications` — Ember và Opus duyệt `fb205da7a`, đã gộp vào main tại `ee5d0547e`. Formatter chuyển nguyên file sang platform, giảm 5 vi phạm boundary. 87 test sau khi gộp, typecheck, lint và i18n đều đạt.
- [x] `offline` — lượt toàn module đã gộp tại `653baf144`.
- [x] `onboarding` — Ember và Opus duyệt `667ae2ab3`, gộp tại `390a64c31`. Tiến độ đồng thời giữ đủ các mục và thời điểm hoàn tất đầu tiên. 54 test sau khi gộp, typecheck, lint và i18n đạt. Trên PostgreSQL 16 có 8 test đạt; Ember chạy lại 6 test đạt.
- [x] `page-locks` — Ember và Opus duyệt `f5f5c112e`; gộp tại `882b944e5`. 108 test trên main, gồm port-list và redirect-imports, typecheck, lint và i18n đạt. Đã dọn worktree và nhánh tạm.
- [x] `pdf` — lượt toàn module đã gộp tại `1b3ddfec4`.
- [x] `platform` — hàm đọc số liệu Linux dùng chung tại `71bf59961`, gộp `80fb4dccd`. Hai review đạt, 69 test sau merge, typecheck, lint và i18n đạt. Đã xóa worktree và nhánh.
- [x] `publishing` — Ember và Opus duyệt `66f185d8e`, đã gộp tại `a05f8b6d4`. Bỏ vòng phụ thuộc nội bộ cuối cùng và một vi phạm boundary. 83 test sau khi gộp, typecheck, lint và i18n đạt; chưa chạy trên trình duyệt. Đã cập nhật đường dẫn trong tài liệu flashcards tại `f8e396aef`.
- [x] `record-access` — Ember và Opus duyệt `572797f22`; gộp tại `fd0ecea62`. 95 test trên bản gộp gồm quyền trang, bản ghi, trường và hiển thị công khai. Typecheck, lint và i18n đạt.
- [x] `scheduling` — lượt toàn module đã gộp tại `51e4a0dd8`.
- [x] `screens` — đã gộp một phần tại `d5aa7df9f`; `a5b9f1500` dùng kiểu BlockHit từ API; JavaScript trình sửa khớp từng byte. 57 test, typecheck, lint và i18n đạt. Ember và Opus đã duyệt, gộp tại `64d88e685`. Chỉnh mapping của hook tại `baedcbf7d`. 83 test chung trên main, typecheck, lint và i18n đạt.
- [x] `search` — Ember và Opus duyệt `21a87094f`, gộp tại `605565e79`. Bộ lọc và cột dùng chung hàm tra cứu trường mà người đọc được phép thấy. Test collections, query-block, boundary và sync, typecheck, lint và i18n đạt trên main.
- [x] `settings` — gom cách xác định mức cài đặt tại `ed3aab28e`, gộp `70deabb2d` sau hai review. 52 test sau merge, typecheck, lint và i18n đạt. Đã dọn worktree và nhánh.
- [x] `settings-kit` — Ember và Opus đã duyệt `121721e102`. Đã gộp vào main tại `820e84f9f`, 85 test sau khi gộp đều đạt. Trên worktree, 148 test đạt, 924 so sánh route key khớp và Chromium xác nhận back/forward.
- [x] `shared` — xử lý giờ địa phương tại `66101f7b3`, gộp `fcf8d7c3d`. 107 test, typecheck, lint và i18n đạt trên main. Đã dọn worktree, nhánh và bằng chứng.
- [x] `study` — lượt toàn module đã gộp tại `f8dbaf50f`.
- [x] `tasks` — lượt toàn module đã gộp tại `5176d2cc2`.
- [x] `templates` — lượt toàn module đã gộp tại `57cece6f1`.
- [x] `timetracking` — Ember và Opus duyệt `819d0f75f`, đã gộp tại `27169c4f6`. 61 test sau khi gộp, typecheck, lint và i18n đạt. Trên macOS, test Undo dùng Control+Z thất bại trên cả bản gốc và bản sửa; luồng dùng Command+Z đạt.
- [x] `transcription` — Ember và Opus duyệt `f0641d9d1`, gộp tại `90aab7531`. 112 test sau khi gộp, typecheck, lint và i18n đạt. So sánh với bản gốc trên 361 đầu vào cho cùng thời lượng, điểm cắt, byte và lỗi. Chưa thử thu âm trực tiếp.
- [x] `ui` — dùng chung kiểm tra ranh giới heading tại `0dc793932`, gộp `12301f810`. 52 test, typecheck, lint và i18n đạt. Đã dọn worktree, nhánh và cache.
- [x] `viewers` — lượt toàn module đã gộp tại `5672d2a8b`.
- [x] `whiteboards` — đường nối gấp khúc gộp tại `910e1c602` sau hai review. 86 test sau merge, typecheck, lint và i18n đạt. Đã dọn worktree và nhánh.
- [x] `workflows` — gộp graph-store tại `26f58e16a`; 120 test, typecheck và lint đạt; đã dọn worktree và nhánh.
- [x] `workspaces` — Ember và Opus duyệt `fed4794db`, gộp tại `856b727b8`. 52 test, typecheck, lint và i18n đạt trên main. Đã dọn worktree và tài nguyên tạm.

## Điều kiện đóng mỗi lượt

Chạy test hành vi ở caller, typecheck, lint, i18n và kiểm tra boundary/upstream liên quan. Gửi cùng diff cho Ember và Opus, xử lý finding, gộp vào main local, kiểm tra lại và cập nhật checklist.
