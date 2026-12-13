# 09 · Kiểm kê luồng dữ liệu sau khi chuyển sang Start

[Kết quả migration](results.md) · [Theo từng lời gọi](query-inventory.tsv) · [Theo module](query-counts.tsv) · [Mã quét](query-inventory.mjs)

Chạy `node docs/migrations/tanstack/query-inventory.mjs` từ thư mục gốc để tạo lại hai bảng TSV. Lần quét này đọc 3.366 file TypeScript trong `modules`, `app` và `src`, bỏ qua file khai báo và route tree sinh tự động.

Có **956 vị trí gọi**, gồm 834 lời gọi transport, 71 lời gọi qua hàm bọc và 51 hook. Một lần đọc có thể hiện ở cả hook và transport. Các con số đếm vị trí trong mã, không đo số endpoint riêng biệt hay số request khi sử dụng.

| Phân loại | Số vị trí | Chủ sở hữu |
| --- | ---: | --- |
| query, mutation | 83 + 4 | TanStack Query, gồm cả hook dùng chung |
| write-or-command, interaction | 411 + 65 | Event handler và transport thực thi lệnh |
| subscription, specialized | 132 + 97 | Polling, subscription, upload, media, realtime, offline và request ghép |
| snapshot-or-embed | 9 | Workspace, database và embed đọc theo vòng đời trang |
| server, service | 23 + 11 | Server handler và service |
| helper, transport-helper | 20 + 4 | Hàm dùng chung, lệnh workflow, session công khai, PDF, editor và cửa sổ dữ liệu |
| effect-read | 97 | Các nhóm còn giữ lifecycle riêng bên dưới |

Bảng TSV ghi rõ file, dòng, hàm, loại lời gọi, HTTP method suy ra, biểu thức URL hoặc key, action, trigger, nhóm xử lý và chính sách Query. Quét AST lần theo import, alias trực tiếp, callback và caller tĩnh. Trường `signal` chỉ đánh dấu khi thấy tham số trong lời gọi. Các URL ghép, hàm truyền qua prop, callback động và alias qua object cần đối chiếu mã nguồn. Với các điểm có nhiều caller, một dòng có thể ghi nhiều trigger. Nếu xuất hiện nhóm `inspect` khi quét lại, kiểm tra thủ công trước khi xếp nhóm.

## Các resource đã chuyển

Các panel dùng prefix `["account", accountId, workspaceId, locale]`. Chỉ gửi khi có phiên đăng nhập, có đủ tham số và UI cần dữ liệu. Mặc định `staleTime` và `gcTime` đều bằng 0, không lưu xuống ổ đĩa, không tự retry, không tự tải lại khi focus hoặc kết nối trở lại. Hủy request qua AbortSignal, bao gồm khoảng đợi gõ. Transport vẫn chịu trách nhiệm cho lỗi phiên, ETag và cơ chế retry đã có. Lệnh ghi chỉ đi qua một đường gửi.

| Resource | Key sau prefix và điều kiện | Cập nhật và kiểm thử liên quan |
| --- | --- | --- |
| Related pages và tiêu đề gần giống | `related` theo page và row, `duplicate` theo workspace, title, database và ID loại trừ | Tối thiểu 4 ký tự, chờ 400 ms. Record dùng chung request context trong 3 giây theo tài khoản, ID trang và record. Đóng một panel không hủy request của panel khác. Xem `request-dedupe.test.ts` |
| Command palette | `palette-decks` theo workspace và zone khi online, `palette-recent` theo loại và space khi chưa gõ, `palette-chat` và `palette-search` theo từ khóa và bộ lọc, `palette-preview` theo trang, row và loại | Chờ 250 ms cho chat và 200 ms cho tìm kiếm. Preview không ghi visit. Xem `command-palette`, `search-palette` |
| Chi tiết page, row và database | `version-changes` theo snapshot, bản đối chiếu và số lần restore, `space-cards` theo space, thuộc tính và version các trang, `git-links` và `whiteboard-backlinks` theo page, row, `sprint-charts` theo sprint và version | Đổi version hoặc restore sẽ lấy lại đúng dữ liệu. Xem `version-history`, `subspace-overview`, `sprints` |
| Tài liệu, học tập, nhật ký | `citations` theo workspace, lần import và trạng thái mở. `study-stats` theo deck hoặc workspace, zone, version. `journal-events` theo page và zone khi bật lịch | Đổi deck hoặc ngày sẽ bỏ kết quả cũ. Xem `study-optimize`, `journal-extras`. Hộp thoại trích dẫn cần kiểm tra riêng thao tác import |
| Cuộc gọi và công khai | `meeting-attendance` theo meeting, `call-log` theo workspace và channel, `public-sharing` khi mở chia sẻ | Mỗi lần mở lấy trạng thái quyền từ server. Kiểm tra lịch sử cuộc gọi và hộp thoại chia sẻ |
| Hạn mức cá nhân | `ai-quota` khi tài khoản dùng AI của instance | Dùng lại tối đa 60 giây, trang chi tiết luôn tải mới. Xem `ai-quota` |
| Quản trị | `admin-summary` cho onboarding và settings của admin, `admin-storage` khi mở mục lưu trữ | Làm mới khi về trang tổng quan hoặc bấm reload. Xem `admin-operations`, `onboarding` |
| Cài đặt | `settings` + URL đầy đủ + refreshKey. Bao gồm security, messengers, diagnostics, directory, AI rule và quota, workflow limits, operations, monitoring errors, upstream, incident và report | Lệnh trả DTO mới sẽ hủy GET cũ và thay đúng key. Token directory mới tạo chỉ tới người gọi. Xem `notification-settings`, `directory-groups`, `security-incidents`, `monitoring-tabs`, `content-reports` |
| Danh sách admin | `admin-reports` theo bộ lọc và từ khóa, `admin-restarts` theo filter, limit và lần reload | Infinite query dùng offset, lần lượt 30 và 20 mục. Report chờ 300 ms, reload restart tối đa 100 dòng. Xem `content-reports`, `restarts` |
| Tạo database và chuyển file vào record | `database-templates` theo workspace, `media-file-fields` theo workspace, mode và database đích | Danh sách tải chậm giữ lựa chọn người dùng. Đổi database đặt lại trường file và chờ metadata mới trước khi cho gửi. Xem `query-panels`, `notes-databases`, `media-reuse` |
| Nơi tạo task | `task-targets` theo workspace và trạng thái mở | Mở picker tải danh sách và đồng bộ lựa chọn, Alt + phím mũi tên gọi lại khi cần. Xem `my-tasks-target`, `my-tasks-target-tab`, `my-tasks-target-journal` |
| Việc đã hoàn thành trong journal | `journal-completed` theo journal, trang ngày, múi giờ và bộ lọc | Tải lại khi focus hoặc tab hiện lại. Lưu bộ lọc bằng mutation tuần tự theo tài khoản và journal. Lỗi trả về lựa chọn đã lưu. Xem `journal-completed`, `journal-completed-edit` |
| Quota ghi âm | `transcription-quota` khi recorder đang mở và có transcription | Đóng recorder hủy GET. Stream, thu âm và upload vẫn do recorder quản lý. Xem `voice-note`, `transcription-quota` |
| Tìm ảnh whiteboard | `gif-support` khi có thể tìm ảnh và mở panel | Chỉ giữ cờ hỗ trợ GIF trong bộ nhớ của phiên, `staleTime` và `gcTime` đều là `Infinity`. Tìm ảnh và nhập ảnh vẫn theo thao tác. Cần kiểm tra với nhà cung cấp GIF đã bật |
| Template whiteboard và rack | `board-templates` theo trang, revision và tab riêng, `rack-templates` theo trang, quyền guest và revision | Save hoặc delete tăng revision. Thư viện rack nhận thêm sự kiện thay đổi, guest không tải dữ liệu riêng. Xem `whiteboard-board`, `whiteboard-racks` |

Meeting settings dùng key riêng `["account", accountId, "meeting-settings", workspaceId, locale]`. Lệnh ghi tuần tự theo tài khoản và workspace. UI áp các thay đổi đang chờ lên dữ liệu server xác nhận gần nhất, bỏ riêng thay đổi lỗi. Chặn GET về muộn khi lưu thành công và hủy lệnh đang chờ lúc đăng xuất. Xem `meeting-settings-query.test.ts`, `meeting-languages`, `meetings-settings-rollback`, `meeting-block-ui`.

Snapshot dùng `["snapshot", accountId, locale, key]` với `boot:<workspace>`, `page:<page>`, `row:<page>:<row>`. ID trang là duy nhất. Mỗi bootstrap loại dữ liệu ngoài tập trang còn quyền truy cập. Query giữ payload, còn appCache quản lý version, thứ tự loại bỏ và sessionStorage. Đổi tài khoản hoặc ngôn ngữ loại dữ liệu cũ. Journal, PIN và trang khóa không vào cache. Trang mã hóa và workflow chỉ ở bộ nhớ. Đổi sang policy chặt hơn xóa bản lưu cũ và record liên quan. Prefetch có header riêng, hủy khi đổi phiên và không thay thế bản live đã cập nhật. Xem `query-snapshots.test.ts`, `swr-cache.test.ts`, `bootstrap-cache.test.ts`, `page-switch`, `workspace-live`, `ux-feel`, `e2ee`.

## Kết quả kiểm thử 13/12/2026

- TypeScript và bộ 123 test Node cho cache, rollback, bootstrap, module, bản dịch, journal, media, quota và tab đều đạt.
- Playwright desktop đạt 20 test, bỏ qua 1 test chỉ dành cho cảm ứng. Playwright mobile đạt 3 test, gồm test cảm ứng đó.
- Hai test mới trong `query-panels.spec.ts` dùng API thật. Một test giữ GET template tới khi đã chọn loại database khác rồi kiểm tra sau khi template xuất hiện. Test còn lại đổi database đích khi hai database có chung tên trường file, sau đó đối chiếu record đã lưu ở cả hai nơi.
- Bộ test cũng phát hiện tab ghi đè `#new` trước khi app mở hộp thoại. Khi khôi phục layout, tab chờ app đọc các hành động mở một lần. `notes-databases` và `quick-capture` đã chạy lại thành công.

## Những luồng còn dùng effect

Cột `triage` trong [bảng chi tiết](query-inventory.tsv) tách 97 vị trí còn lại theo ràng buộc. Cả 8 lần đọc trong nhóm `panel-or-list` đã chuyển sang Query. Đây là số vị trí gọi, không phải số lỗi lint.

| Nhóm | Số vị trí | Ràng buộc |
| --- | ---: | --- |
| stateful-feature | 62 | Draft và form, chuyển đổi record, lịch, import, workflow, AI, đồng bộ và các lệnh sửa có state cục bộ. Cần kiểm thử rollback và reload theo từng tính năng trước khi thay đổi |
| subscription-or-realtime | 13 | Chat, typing, push, comments, polling và cập nhật theo sự kiện |
| auth-or-grant | 11 | Session, token, nguồn lịch, domain, cấp quyền, webhook và thư đến. Không đưa secret vào query key hay cache dùng dài hạn |
| page-snapshot | 11 | Trang nhúng, nội dung vẽ, bootstrap và trang đích theo selection. Giữ semantics visit, quyền và generation |

Các luồng trên vẫn hoạt động qua transport hiện tại. Code không thay Yjs, hàng đợi offline, upload hay cơ chế ghi nhận lượt mở trang.
