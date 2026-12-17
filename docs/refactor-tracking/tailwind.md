# Todo · Tailwind v4

Mốc kiểm kê trên main: `4931ea2d4`. Dấu [x] dưới đây ghi nhận đúng phạm vi được nêu. Một file có @source chỉ chứng minh Tailwind quét file đó.

## Đang làm và phần đã gộp gần nhất

- [x] Settings / Monitoring · danh sách lỗi và bộ lọc · Ember và Opus đã review `866503e56`; gộp vào main tại `723becaae`. Đạt 85 test trên bản gộp, typecheck và lint. Bốn cặp ảnh trước/sau khớp.
- [x] Settings / Monitoring · danh sách khuyến nghị, ngưỡng và quy tắc · `9169e29d4`.
- [x] Whiteboards · trang PDF, chú thích và thanh điều khiển embed · `035d5fd7d`.
- [x] Whiteboards · hộp chọn trang PDF · Ember và Opus duyệt `7232412cd`; gộp vào main tại `fb86e1cdc`, đạt 68 test trên bản gộp.
- [x] Whiteboards · kiểm tra trong ứng dụng đầy đủ tại `7232412cd`, Chromium desktop, locale de. Menu tải PDF: khoảng sai bị chặn, trang 2 và 3 nằm trong một phần tử có điều hướng. Kéo thả: trang 1 và 4 tạo đúng hai phần tử riêng. Cả hai test đạt (30,6 giây).
- [x] Whiteboards · tùy chọn bút và bút đánh dấu. Ember và Opus đã duyệt `e9f795e9b`. Đã gộp tại `181814221`, 78 test trên main, typecheck và lint đều đạt. Sáu ảnh dark mode desktop/phone khớp với bản trước.
- [x] Whiteboards · Frames · Ember và Opus đã duyệt `2babdf0f2`. Gộp vào main tại `e85896eea`. 78 test, typecheck, lint và kiểm tra bảng cn đạt trên bản gộp. Bốn test trình duyệt trên worktree đạt. Ảnh ghi chú desktop khác hai pixel, bảy cặp ảnh còn lại khớp hoàn toàn.
- [x] Settings / Monitoring · thanh tab. Ember và Opus duyệt `953012ff8`, gộp tại `c99c7e0e4`. 18 cặp ảnh trong app khớp, spec mobile đạt. Test Back desktop thất bại cả ba lần trên bản gốc. Trên main `0d805d993`, bộ 110 test tích hợp với instance, typecheck, lint và i18n đều đạt.
- [x] Settings / Monitoring · Communications. Ember và Opus duyệt `cd887c8da`, gộp tại `1dbdc98b2`. 93 test sau khi gộp, typecheck và lint đạt. 19/20 cặp ảnh khớp; tiêu đề trên điện thoại cảm ứng tăng từ 13,5 lên 15px theo thang chữ của ứng dụng.
- [x] Settings / Monitoring · chi tiết lỗi và lịch sử khởi động lại. Ember và Opus duyệt `9de514274`, gộp tại `8e1ef462a`. Sửa nền dự phòng của stack trace tại `34d77d197`, kiểm tra bằng PostCSS. 107 test trên main, typecheck và lint đạt. Tám cặp ảnh trước bản sửa khớp; Chromium xác nhận Enter mở và Space đóng.
- [x] Settings / Monitoring · lưới thẻ. Ember và Opus duyệt `eb7c35234`, gộp tại `559576e21`. Bố cục khớp ở bốn chiều rộng, margin 16px trong grid và 14px trong panel. 11/12 ảnh khớp; ảnh 876px khác 17 pixel. 130 test chung trên main `01ae7c889`, typecheck, lint và i18n đạt.
- [x] Settings / Monitoring · hộp xem trước báo lỗi. Ember và Opus duyệt `7a78af5b7`, gộp tại `99b38304e`. 120 test chung với documents trên main đạt, cùng typecheck, lint và i18n. Tám cặp ảnh modal trên worktree khớp.
- [x] Settings / Monitoring · số liệu yêu cầu bị từ chối. Ember và Opus đã review `35d289d3c`; bổ sung đích globals.css cho breakpoint dùng chung tại `f4debaa6a` và xác minh bằng cssRewritesOf. Gộp tại `5ae421f6c`. 73 test trên main, typecheck và lint đạt.
- [x] Settings / Monitoring · bộ lọc sự kiện. Ember và Opus duyệt `5187601c5`, gộp tại `871ad42db`. 83 test trên main, typecheck và lint đạt. Cả 15 cặp ảnh trên worktree khớp.
- [x] Settings / Monitoring · nút thao tác nhanh. Ember và Opus đã duyệt `048ad2515`, gộp vào main tại `032006747`. 73 test sau khi gộp, typecheck và lint đạt. Chromium xác nhận breakpoint 520/521px và thứ tự focus của cả sáu điều khiển.
- [x] Settings / Monitoring · kiểm kê thẻ Traffic tại `032006747`: thẻ đã dùng Tailwind v4.
- [x] Settings / Monitoring · thanh đo CPU và bộ nhớ dùng ShareBar. Ember và Opus đã duyệt `88f1c7cb2`; gộp tại `df14b6efa`. 76 test sau khi gộp, typecheck và lint đạt. Tám cặp ảnh Chromium khớp từng pixel. Giá trị thiếu được đối chiếu qua mã nguồn.
- [x] Settings / Monitoring · 14 bảng ở 6 file, gồm 4 bảng thống kê AI. Ember và Opus duyệt `1c5bc232a`; gộp tại `b834d59a6`. Bổ sung mapping tới stylesheet chứa breakpoint. 81 test, typecheck và lint đạt trên main; 16 cặp ảnh khớp từng pixel trên worktree.
- [x] Settings / Monitoring · Ember và Opus duyệt `9d7ef216e` cho 2 thanh công cụ và 7 nhãn bộ chọn. Gộp vào main tại `6fc9c994a`; 73 test, typecheck và lint đạt. 16 trường hợp Chromium khớp bố cục và tương tác ở cỡ chữ gốc mặc định; 10 cặp ảnh khớp từng pixel.
- [x] Settings / Monitoring · 10 ghi chú và các nút hành động. Ember và Opus duyệt `6e7ab8d5c`, gộp tại `2e5e855c6`. 93 test, typecheck và lint đạt trên main; bỏ qua 1 test chỉ chạy trên PostgreSQL. Ảnh cắt khớp từng pixel; chưa chạy callback nút trong trình duyệt.
- [x] Settings / Monitoring · lịch sử cảnh báo `23feb8caf` từ main `2e5e855c6`; 81 test, typecheck và lint đạt. Tám cặp ảnh Chromium khớp từng byte, đã kiểm tra bàn phím và dữ liệu lưu. Ember và Opus đã duyệt, gộp tại `0adbb4626`. 73 test, typecheck và lint đạt trên main.
- [x] Settings / Monitoring · thanh tỷ lệ sử dụng AI (`ShareBar`). Ember và Opus duyệt `222814b13`; đã gộp tại `6c555940d`, đạt 76 test sau khi gộp, typecheck và lint. Trên worktree, 33 test, typecheck và lint đạt. Ảnh cắt từ fixture Chromium khớp từng pixel ở 1280px sáng/LTR và 390px tối/RTL. Đã kiểm tra ngưỡng cảnh báo 90%.
- [x] Settings / Monitoring · 7 thân thẻ. Ember và Opus duyệt `36e3cb328`, gộp tại `e384a3bc0`. 73 test, typecheck và lint đạt trên main. Đã dọn worktree và ảnh so sánh.
- [x] Settings / Monitoring · chữ nhỏ và giá trị số tại 6 vị trí. Ember và Opus duyệt `72f4668ab`; gộp tại `dfdca82ae`. 73 test, typecheck, lint và guard Tailwind đạt trên main. Đã dọn worktree, dependencies và nhánh tạm.
- [x] Settings / Monitoring · 17 tiêu đề phụ. Ember và Opus duyệt `1f8f4f178`, bổ sung hai đích mapping tại `cbf41df6e`, gộp tại `05c1d25a8`. 82 test, typecheck, lint và kiểm tra Tailwind đạt trên main. Đã dọn worktree, nhánh tạm, ảnh và log.
- [x] Settings / Monitoring · hai thông báo lỗi Operations. Ember và Opus duyệt `a2090c86e`, gộp tại `8a691c3c2`. 64 test, typecheck, lint và guard Tailwind đạt trên main. Đã dọn worktree, nhánh và ảnh.

## Các phần đã ghi nhận trong kế hoạch

- [x] U0
- [x] U2 `viewers` còn lại
- [x] U3 facade + shadcn
- [x] U4 `forms`
- [x] U4+ `notifications`
- [x] U4+ `comments`
- [x] U4+ `issues`
- [x] U4+ `editor-kit`
- [x] U4+ `admin`
- [x] U4+ `math`
- [x] U4+ `templates`
- [x] U4+ `offline`
- [x] U4+ `contacts`
- [x] U4+ `study`, phần 1
- [x] U4+ `pdf`
- [x] U4+ `ai`
- [x] U4+ `meetings`
- [x] U4+ `study`, phần 2
- [x] U4+ `study`, phần 3
- [x] U4+ `workflows`
- [x] U4+ `scheduling`
- [x] U4+ `calls`
- [x] U4+ `study`, phần 4, phần cuối
- [x] U4+ `chat`
- [x] U4+ `tasks`
- [x] U4+ `settings`, phần 1
- [x] U4+ `settings`, phần 2
- [x] U4+ `whiteboards`, phần 1
- [x] U4+ `whiteboards`, phần 2
- [x] U4+ `whiteboards`, phần 3
- [x] U4+ `settings`, phần 3
- [x] U4+ `settings`, phần 4
- [x] U4+ `whiteboards`, phần 4
- [x] U4+ `settings`, phần 5
- [x] U4+ `settings`, phần 6a
- [x] U4+ `whiteboards`, phần 6
- [x] U4+ `settings`, phần 6b
- [x] U4+ `settings`, phần 6c
- [x] U4+ `whiteboards`, phần 7
- [x] U4+ `settings`, phần 6d
- [x] U4+ `whiteboards`, phần 8
- [x] U4+ `settings`, phần 6e
- [x] U4+ `whiteboards`, phần 9
- [x] U4+ `whiteboards`, phần 10
- [x] U4+ `settings`, phần 6f
- [x] U4+ `whiteboards`, phần 11
- [x] U4+ `settings`, phần 6g
- [x] U4+ `whiteboards`, phần 12
- [x] U4+ `settings`, phần 6h
- [x] U4+ `whiteboards`, phần 13
- [x] U4+ `settings`, phần 6i

Chi tiết phạm vi và ngoại lệ nằm trong `docs/refactor-plan.md`, bước 5.

## Kiểm kê theo module

Đóng mục sau khi đối chiếu JSX, DOM/SVG tạo động, style inline và selector còn được dùng từ app hoặc module khác. Ghi rõ ngoại lệ cần giữ cho export, print, vendor hoặc giá trị động. Các mục đã có @source vẫn cần đối chiếu phần còn lại.

- [ ] `admin` — rà CSS còn lại sau 1 khai báo @source.
- [ ] `ai` — rà CSS còn lại sau 1 khai báo @source.
- [ ] `api` — xác minh có tạo giao diện hoặc sở hữu CSS; ghi lý do nếu ngoài phạm vi.
- [ ] `app-shell` — rà 24 file TSX và các selector liên quan.
- [x] `appearance` — giữ CSS runtime cho theme/font/print. Sửa test :root tại `6aaad13ec`; 68 test đạt. Đã dọn worktree và nhánh.
- [ ] `auth` — rà 25 file TSX và các selector liên quan.
- [x] `calendar` — panel CalDAV và sáu file giao diện đã gộp. Commit tích hợp `542779b18`: 123 test đạt, typecheck và lint đạt. Đã dọn worktree và nhánh tạm.
- [ ] `calls` — rà CSS còn lại sau 1 khai báo @source.
- [x] `capture` — gộp tại `2b2661dbb`; 110 test, typecheck và lint đạt trên main. Đã rà 7 file UI và dọn worktree, build và dữ liệu snapshot.
- [ ] `chat` — rà CSS còn lại sau 1 khai báo @source.
- [ ] `comments` — rà CSS còn lại sau 1 khai báo @source.
- [ ] `contacts` — rà CSS còn lại sau 1 khai báo @source.
- [ ] `database-model` — rà CSS còn lại sau 1 khai báo @source.
- [ ] `databases` — đang rà từ main `e384a3bc0`.
- [ ] `document-model` — rà 3 file TSX và các selector liên quan.
- [ ] `documents` — rà 66 file TSX và các selector liên quan.
- [x] `drawio` — Khung và thông báo tại `f6c2ef1cc`, vỏ hộp thoại gộp tại `557aac34a` sau hai review. Đồng bộ cỡ chữ Monitoring tại `1da61b973`; 104 test đạt, typecheck/lint đạt. Đã dọn worktree và nhánh. Giữ selector preview cho HTML cũ chỉ có class, thiếu data-drawio. Hai probe và 41 test đạt; đã dọn worktree và nhánh kiểm kê.
- [ ] `editor-kit` — rà CSS còn lại sau 6 khai báo @source.
- [ ] `feature-modules` — rà 4 file TSX và các selector liên quan.
- [ ] `files` — rà 8 file TSX và các selector liên quan.
- [ ] `forms` — rà CSS còn lại sau 1 khai báo @source.
- [ ] `home` — rà 4 file TSX và các selector liên quan.
- [ ] `i18n` — rà 1 file TSX và các selector liên quan.
- [ ] `import-export` — rà 11 file TSX và các selector liên quan.
- [x] `instance` — đã kiểm kê tại `871ad42db`: 9 file TypeScript cấu hình instance. Không có component dựng giao diện hoặc stylesheet để chuyển.
- [ ] `issues` — rà CSS còn lại sau 1 khai báo @source.
- [ ] `journal` — rà 8 file TSX và các selector liên quan.
- [ ] `marketplace` — rà 2 file TSX và các selector liên quan.
- [ ] `math` — rà CSS còn lại sau 1 khai báo @source.
- [ ] `mcp` — xác minh có tạo giao diện hoặc sở hữu CSS; ghi lý do nếu ngoài phạm vi.
- [ ] `meetings` — rà CSS còn lại sau 1 khai báo @source.
- [ ] `mobile` — rà 4 file TSX và các selector liên quan.
- [ ] `notebooks` — rà 34 file TSX và các selector liên quan.
- [ ] `notifications` — rà CSS còn lại sau 1 khai báo @source.
- [ ] `offline` — rà CSS còn lại sau 5 khai báo @source.
- [ ] `onboarding` — rà 4 file TSX và các selector liên quan.
- [x] `page-locks` — đã kiểm kê tại `871ad42db`: 7 file TypeScript xử lý khóa, truy vấn và tín hiệu mở khóa. Không có component dựng giao diện hoặc stylesheet để chuyển.
- [ ] `pdf` — rà CSS còn lại sau 1 khai báo @source.
- [ ] `platform` — xác minh có tạo giao diện hoặc sở hữu CSS; ghi lý do nếu ngoài phạm vi.
- [ ] `publishing` — rà 26 file TSX và các selector liên quan.
- [x] `record-access` — đã kiểm kê tại `871ad42db`: 7 file TypeScript kiểm tra quyền trên bản ghi và trường. Không có component dựng giao diện hoặc stylesheet để chuyển.
- [ ] `scheduling` — rà CSS còn lại sau 1 khai báo @source.
- [ ] `screens` — rà 7 file TSX và các selector liên quan.
- [ ] `search` — rà 3 file TSX và các selector liên quan.
- [ ] `settings` — rà CSS còn lại sau 18 khai báo @source.
- [ ] `settings-kit` — rà 4 file TSX và các selector liên quan.
- [ ] `shared` — xác minh có tạo giao diện hoặc sở hữu CSS; ghi lý do nếu ngoài phạm vi.
- [ ] `study` — rà CSS còn lại sau 1 khai báo @source.
- [ ] `tasks` — rà CSS còn lại sau 1 khai báo @source.
- [ ] `templates` — rà CSS còn lại sau 1 khai báo @source.
- [ ] `timetracking` — rà 1 file TSX và các selector liên quan.
- [ ] `transcription` — rà 1 file TSX và các selector liên quan.
- [ ] `ui` — rà 41 file TSX và các selector liên quan.
- [ ] `viewers` — rà CSS còn lại sau 6 khai báo @source.
- [ ] `whiteboards` — rà CSS còn lại sau 22 khai báo @source.
- [ ] `workflows` — rà CSS còn lại sau 1 khai báo @source.
- [x] `workspaces` — Ember và Opus duyệt `fed4794db`, gộp tại `856b727b8`. 52 test, typecheck, lint và i18n đạt trên main. Đã dọn worktree và tài nguyên tạm.

## CSS chung và nghiệm thu

- [ ] Rà stylesheet ngoài modules, gồm globals, các route trong app, responsive, print và facade. Quy từng rule còn lại về nơi sử dụng.
- [ ] Kiểm tra mapping upstream, @source, cn và lint. Đối chiếu ảnh cắt trước/sau ở các trạng thái có thay đổi.
- [ ] Chạy kiểm tra tích hợp theo kế hoạch. Ghi commit đã vào main, kết quả và các ngoại lệ được chấp nhận.
