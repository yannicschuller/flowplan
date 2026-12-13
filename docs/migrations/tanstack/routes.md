# Danh mục URL cần bảo toàn

[Kiến trúc](architecture.md) · [Kết quả migration](results.md)

Các pattern bên dưới lấy từ thư mục app. Dùng ký hiệu $param của Start để thể hiện tham số. Với route con cần giao diện độc lập, dùng index route hoặc route không lồng layout để tránh trang cha vô tình render hai lần. Kiểm tra từng URL bằng direct request, reload, client navigation và Back. URL có token chỉ dùng fixture giả.

## 22 page hiện hữu

| File hiện tại                         | URL đích                | Phần | Ca cần đối chiếu                                      |
| ------------------------------------- | ----------------------- | ---- | ----------------------------------------------------- |
| `app/page.tsx`                        | `/`                     | 08   | Phiên, invite, 2FA, workspace cuối, capture mobile    |
| `app/api/docs/page.tsx`               | `/api/docs`             | 07   | Trang HTML SSR, quyền xem OpenAPI, hoạt động trước JS |
| `app/demo/page.tsx`                   | `/demo`                 | 07   | Chính sách demo, không tạo user khi preload           |
| `app/email-change/page.tsx`           | `/email-change`         | 07   | Token, xác nhận, lỗi hết hạn                          |
| `app/forms/[token]/page.tsx`          | `/forms/$token`         | 07   | Form công khai, đóng form và submit đúng một lần      |
| `app/link-account/page.tsx`           | `/link-account`         | 07   | Pending cookie và liên kết OIDC                       |
| `app/login/page.tsx`                  | `/login`                | 07   | Trước và sau đăng nhập, redirect, title               |
| `app/meet/[token]/page.tsx`           | `/meet/$token`          | 07   | Guest không cần tài khoản, no-referrer                |
| `app/meet/r/[token]/page.tsx`         | `/meet/r/$token`        | 07   | Phản hồi lời mời, không khớp nhầm guest               |
| `app/passkey-add/page.tsx`            | `/passkey-add`          | 07   | Phiên hợp lệ, challenge lỗi hoặc hết hạn              |
| `app/presenter/page.tsx`              | `/presenter`            | 07   | Cửa sổ trình chiếu, khởi tạo client                   |
| `app/reactivate/page.tsx`             | `/reactivate`           | 07   | Tài khoản không hoạt động, trạng thái lỗi             |
| `app/register/page.tsx`               | `/register`             | 07   | Đăng ký bật/tắt, invite và redirect                   |
| `app/report/page.tsx`                 | `/report`               | 07   | Quyền report, target hợp lệ, tắt chức năng            |
| `app/reset/page.tsx`                  | `/reset`                | 07   | Reset hợp lệ, token đã dùng và hết hạn                |
| `app/share-target/page.tsx`           | `/share-target`         | 07   | title/text/url qua local login hoặc OIDC              |
| `app/share/[token]/page.tsx`          | `/share/$token`         | 07   | Public host, custom domain, quyền guest, embed        |
| `app/share/[token]/[pageId]/page.tsx` | `/share/$token/$pageId` | 07   | Subpage được phép và ngoài phạm vi share              |
| `app/templates/page.tsx`              | `/templates`            | 07   | Gallery SSR, title và sitemap                         |
| `app/templates/[id]/page.tsx`         | `/templates/$id`        | 07   | Canonical, 404, import sau đăng nhập                  |
| `app/ticket/[token]/page.tsx`         | `/ticket/$token`        | 07   | Ticket riêng tư, thông báo lỗi, robots và referrer    |
| `app/welcome/page.tsx`                | `/welcome`              | 07   | Xem token không tiêu thụ, thiết lập mật khẩu          |

## 13 HTTP route hiện hữu

| File hiện tại                                         | URL đích                                  | Phần | Ca cần đối chiếu                                           |
| ----------------------------------------------------- | ----------------------------------------- | ---- | ---------------------------------------------------------- |
| `app/api/[...path]/route.ts`                          | `/api/$`                                  | 05   | 95 pattern và fallback, cả HEAD, OPTIONS, upload và stream |
| `app/.well-known/apple-app-site-association/route.ts` | `/.well-known/apple-app-site-association` | 06   | Apple app links, JSON và Content-Type                      |
| `app/.well-known/assetlinks.json/route.ts`            | `/.well-known/assetlinks.json`            | 06   | Android app links, đường dẫn có dấu chấm                   |
| `app/.well-known/flowplan-push/route.ts`              | `/.well-known/flowplan-push`              | 06   | Public signing keys theo cấu hình relay và cache           |
| `app/calls-media/[file]/route.ts`                     | `/calls-media/$file`                      | 06   | WASM và audio worklet                                      |
| `app/drawio/[...path]/route.ts`                       | `/drawio/$`                               | 06   | Frame, resource lồng nhau và offline                       |
| `app/i18n/[locale]/route.ts`                          | `/i18n/$locale`                           | 06   | Catalogue tổng và locale lỗi                               |
| `app/i18n/[locale]/[part]/route.ts`                   | `/i18n/$locale/$part`                     | 06   | Catalogue theo chunk và version                            |
| `app/libredwg/[...path]/route.ts`                     | `/libredwg/$`                             | 06   | DWG, JS và WASM                                            |
| `app/llms.txt/route.ts`                               | `/llms.txt`                               | 06   | Plain text và URL public                                   |
| `app/occt/[file]/route.ts`                            | `/occt/$file`                             | 06   | CAD, WASM và tên file không hợp lệ                         |
| `app/pdfjs/[...path]/route.ts`                        | `/pdfjs/$`                                | 06   | Font, cmap và decoder                                      |
| `app/typst/[file]/route.ts`                           | `/typst/$file`                            | 06   | Compiler, renderer và font                                 |

## Ngoài danh sách page và route

- `app/layout.tsx`, `app/error.tsx`, `app/global-error.tsx` và `app/not-found.tsx` chuyển thành root document và các boundary. Kiểm tra status thực của lỗi.
- `app/robots.ts`, `app/sitemap.ts`, `app/manifest.ts` và `app/opengraph-image.tsx` cần endpoint tương đương. Lấy URL metadata thực từ HTML baseline. Giữ APP_URL, ảnh PNG 1200×630, share target, scope và các shortcut đã cài.
- `proxy.ts` xử lý /api/caldav, /api/carddav, /.well-known/caldav, /.well-known/carddav, public host và custom domain. Kiểm tra trước khi bắt route tổng quát.
- Kiểm kê static trong public, URL do SDK và mobile gọi, asset đã lưu offline, callback đăng nhập và link do notification sinh. Danh sách file route không bao phủ các nguồn này.

## Đề xuất URL workspace mới

| Địa chỉ trước đây                | Dạng đề xuất                        | Điều kiện                                |
| -------------------------------- | ----------------------------------- | ---------------------------------------- |
| `/#page=<id>&row=<id>&full=1`    | `/w/page/$pageId?row=…&full=1`      | Giữ chế độ full, kiểm tra quyền row      |
| `/#page=<id>&block=<id>`         | `/w/page/$pageId?block=…`           | Chỉ xóa block sau khi xử lý              |
| `/#settings/…` và `/#admin/…`    | `/w/settings/…`                     | Giữ ánh xạ admin cũ và lịch sử           |
| `/#chat/<id>/<message>`          | `/w/chat/$conversationId?message=…` | Mở đúng tin nhắn theo quyền              |
| `/#capture`, `/#new`, `/#search` | Quick action tương thích            | Kích hoạt một lần rồi khôi phục màn hình |
| `/#setup?config=…`               | Giữ fragment cho dữ liệu nhạy cảm   | Không thêm secret vào request hoặc log   |

Đây là đề xuất để kiểm thử trong phần 12. Chốt URL sau khi kiểm tra collision và khả năng rollback. Không thay đường dẫn public chỉ để khớp cấu trúc file.
