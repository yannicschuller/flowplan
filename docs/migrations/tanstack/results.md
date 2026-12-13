# TanStack Start + Query · Kết quả local ngày 13/12/2026

Số liệu bên dưới thuộc đợt chạy trước lần kiểm tra toàn bộ 681 file spec tại `129b7f43b`. Dữ liệu chi tiết của lần kiểm tra đó được lưu riêng.

[Kiến trúc](architecture.md) · [Danh mục URL](routes.md) · [Danh mục dữ liệu](query-inventory.md) · [Kết quả browser theo spec](browser-results.md)

**Backup** trên `origin/main` là `103efcc9674ff2082261b01dbbbb513e726599c9`. Nhánh local `migration/tanstack-start-query` chứa migration từ `be968523f`. Bản chạy cuối dùng source `77ea5b887`. Các commit tiếp theo chỉ bổ sung kiểm thử và mapping upstream. Chưa chuyển traffic, push nhánh migration hoặc cập nhật instance đang dùng.

## Phạm vi đã chuyển

| Phần  | Kết quả và giới hạn                                                                                                                                                                                                                                                                                              |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 00–05 | Vite, Start, SSR, Router và Node thay runtime Next. Bảo toàn interface HTTP của 96 handler qua `app/http-entry.ts`. Fixture HTTP chạy trên 32 trường hợp đại diện. Kiểm kê handler và kiểm thử HTTP có phạm vi khác nhau.                                                                                        |
| 06–08 | 22 page entry gồm workspace. Giữ i18n, CSP nonce, metadata public, custom domain, login, bootstrap và cơ chế phục hồi khi tải lỗi. Chặn tương tác sidebar và topbar trước khi React gắn xong event handler.                                                                                                      |
| 09–10 | QueryClient riêng theo request, giới hạn cache theo user, workspace và locale. Query cho panel, danh sách, search và các mutation đã chuyển. [956 vị trí gọi](query-inventory.tsv), trong đó 97 luồng đọc vẫn cần lifecycle riêng cho draft, realtime, quyền hoặc snapshot. Giữ Yjs, upload và hàng đợi offline. |
| 11–12 | 23 trường hợp deep link. Đường dẫn hợp lệ `/w/…` được chuẩn hóa về hash bằng redirect 307 online và replace khi mở từ shell offline. Link sai trả 404. Tiếp tục phát hash để bản backup vẫn mở được link. Chưa bật phát URL dạng path hoặc chuyển mọi tương tác nội bộ sang typed navigation.                    |
| 13–15 | Đóng gói Node standalone, worker và image linux/arm64. Kiểm thử SQL, nâng cấp và rollback trên dữ liệu tạm. Đã bỏ dependency Next. Tên biến môi trường legacy và hỗ trợ URL cũ được giữ vì tương thích. Việc chuyển production trong phần 14 vẫn cần yêu cầu phát hành riêng.                                    |

## Bằng chứng

- Checkout sạch cài được bằng `pnpm install --frozen-lockfile`. TypeScript, `pnpm lint`, kiểm tra catalogue, đối chiếu upstream và build đều đạt. Lint thường in cảnh báo cấu hình shadcn. `lint:strict` còn vi phạm cả ở code cũ và code port, gồm anti-slop. Không hạ rule để vượt qua.
- Hai cách chạy test, bundle và TSX, cho cùng kết quả trên macOS với `TZ=UTC`. 7.478 đạt, 33 skip, 1 TODO về thứ tự merge rich text của Yjs 13.6.33. Hai file kiểm tra Docker cần Linux và flock, 50/50 đạt trong container. Tổng cộng 7.528 đạt, 0 fail, không cộng trùng hai cách chạy.
- `pnpm test:contracts`, `pnpm run check:offline` và `pnpm run check:standalone` đạt trên build production. Đã kiểm SQLite, PDF/OCR, upload, backup, restore, ba process, SIGTERM, offline opt-in và mở trực tiếp khi offline. PostgreSQL 17 chạy riêng bằng `scripts/check-standalone-postgres.mjs` với DB tạm.
- Image từ `bf7f479db` chạy với filesystem chỉ đọc, user 1000, ba process, không có mạng ngoài. Health, login, root và templates trả 200, demo trả 403, link hợp lệ trả 307 và link sai trả 404.
- Build sạch `be968523f` và hai nhóm 18 phép đo trên `77ea5b887` đều đạt 36/36 tại 1280 và 390 px. LCP trong 2.500 ms, không có lỗi axe nghiêm trọng. Settings tiếng Nhật dùng 1.541,7 KB gzip, sát ngưỡng 1.542 KB. So sánh riêng 9 vùng UI trước và sau migration cho ảnh giống nhau ở login, Home, account, editor và table desktop. Đây là kiểm tra theo vùng, chưa thay thế toàn bộ visual suite.
- [Diễn tập](rehearse.mjs) dùng cùng origin, browser profile và SQLite tạm qua Next → Start → Next → Start. Gõ lúc offline trên Next, đồng bộ đúng một lần lên Start, mở lại bằng deep link, kiểm tra shell và asset, quay lại Next rồi trở lại Start. Session và nội dung còn nguyên. Script yêu cầu trình duyệt kiểm tra cập nhật worker, chờ worker active và đối chiếu cache mới trước khi reload. Điều hướng ngay trong lúc worker thay phiên vẫn có thể bị treo, đã tái hiện cả khi đổi giữa hai build Next.

## Kết quả trình duyệt

- Trong [428 trường hợp thuộc 102 spec](browser-results.md), 314 đạt lần đầu, 1 đạt khi thử lại, 113 skip theo điều kiện. Không còn ca lỗi sau retry. Hai ca từng mất ký tự khi đổi trang thành record hoặc gõ vào whiteboard đều đạt lần đầu ở lượt này.
- Chạy lại 3 ca desktop bị skip trên instance tạm riêng, tất cả đều đạt. `offline-app` kiểm 1.413 file và 32,8 MB cache. `offline-create-copy` mở editor khi cache thiếu file. `page-share` dùng hai tài khoản thử và đánh dấu email người nhận đã xác minh trong SQLite tạm. Người nhận chỉ thấy trang được chia sẻ. Còn 110 ca skip trong 428 ca đã chọn, gồm điều kiện thiết bị và draw.io chưa bundle.
- Hai ca desktop ngoài bộ trên cũng đạt. `e2ee` kiểm hai người cùng sửa và server chỉ lưu ciphertext. `page-to-record-flush` giữ autosave đang gửi, làm lần lưu đầu lỗi, kiểm tra trang gốc vẫn còn và lần thử lại giữ cả ký tự cuối. Hai unit test mới trong `tests/document-flush.test.ts` đạt riêng, chưa tính vào 7.528 ở trên.
- Khi tạo sticky note, editor nhận focus ngay trong lần render đầu. Hai ca whiteboard desktop và mobile chạy lại 6 lượt đều đạt. Hai lần mô phỏng chậm 120 ms cũng qua, có kiểm tra phím Escape khi nhập bằng IME và Backspace.

- Ca kéo hai file vào Gallery cần retry vì test gửi sự kiện ngay khi thấy container chung của các view. Sau khi chờ tab Gallery có `aria-current="true"`, ca này đạt 10/10 lần chạy độc lập. Giữ nguyên kiểm tra nội dung drop hint và hai record được tạo.

## Chạy lại phần chuyển phiên bản

Từ root của nhánh migration, chuẩn bị bản backup đã build riêng trong thư mục trỏ bởi `NEXT_CHECKOUT`. Dùng bản standalone cùng static và public của đúng commit backup. Script chỉ tạo dữ liệu tạm và dừng từng process trước khi mở process kế tiếp.

```sh
pnpm build
pnpm test:contracts
pnpm run check:standalone
pnpm run check:offline
NEXT_CHECKOUT=/absolute/path/to/built-backup node docs/migrations/tanstack/rehearse.mjs
```

## Đối chiếu 18 luồng ưu tiên

Các dòng dưới ghi phần có bằng chứng tự động. Mỗi tên ngắn trỏ tới file `tests/browser/<tên>.spec.ts`. Xem từng kết quả theo thiết bị trong [bảng browser](browser-results.md). Giữ nguyên trạng thái checklist thủ công cho đến khi chạy đúng từng bước trong 18 luồng.

| Luồng | Bằng chứng chính                                                             | Còn cần kiểm tra trực tiếp                                |
| ----- | ---------------------------------------------------------------------------- | --------------------------------------------------------- |
| J01   | auth-screens, local-auth, start-workspace, session-ended                     | Back sau logout và đổi user trên cùng thiết bị            |
| J02   | invite-links, invite-link-groups                                             | Hover và link hết hạn                                     |
| J03   | workspace-live, subspace-overview, mobile-drawer                             | Chuyển workspace giữa lúc bootstrap, Shift+F10            |
| J04   | search, search-palette, command-palette                                      | EN và JA ở 320 px                                         |
| J05   | history-nav, page-switch, editor-links, route-pending-first-paint            | IME thật, điều hướng đến block khi đang lưu               |
| J06   | database-phone, database-cells-focus, record-quick-edits                     | Bàn phím và dialog Record ở EN và JA                      |
| J07   | database-view-switch-click, database-drop, calendar-touch                    | Đổi đủ bốn view và kiểm tra filter sau reload             |
| J08   | page-share, record-share, public-guest-edits                                 | Thu hồi quyền khi tab bên nhận còn mở                     |
| J09   | live-editing, guest-live-editing, offline-create, diễn tập bốn phiên bản     | Tab cũ nhiều ngày và đổi mạng giữa lúc worker thay phiên  |
| J10   | journal, offline-journal, e2ee chạy riêng                                    | Lock, đổi tài khoản và kiểm tra search trên thiết bị thật |
| J11   | meetings-settings-rollback, query-panels                                     | Đổi workspace khi request đang chờ trên mạng chậm         |
| J12   | delete-account-focus, account-delete                                         | Esc và Cancel EN/JA trên thiết bị thật                    |
| J13   | ai-ask-panel, ai-quota, admin-operations                                     | Stream trên provider thử có credential riêng              |
| J14   | pdf-viewer, pdf-annotate, sheet-database-import, notes-databases, standalone | File lớn thực tế và thiếu tài nguyên                      |
| J15   | public-navigation, public-templates, public-layouts, guest-comment-hydration | Form công khai và custom domain có DNS thật               |
| J16   | workflows, workflow-picker-scroll, restarts                                  | Trigger đúng lúc restart và số thông báo nhận được        |
| J17   | Docker, standalone, PostgreSQL, diễn tập bốn phiên bản                       | Diễn tập với snapshot đã làm sạch và hạ tầng staging      |
| J18   | quick-capture, start-capture, push-test                                      | Electron, iOS, Android, push thật và share target         |

Chưa chạy hết mọi spec, thiết bị vật lý, tích hợp bên thứ ba hay live test trên production. Các bước này không được đánh dấu đạt từ kết quả Chromium.
