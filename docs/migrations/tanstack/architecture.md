# Kiến trúc đích

[Danh mục URL](routes.md) · [Kết quả migration](results.md)

## Phân lớp

- `src/router.tsx` tạo router và QueryClient. `src/routes/__root.tsx` chứa document, head, providers, error và not-found. `src/routes/` chỉ nối URL với module. `src/start.ts` và `src/server.ts` xử lý middleware và request. Entry khởi động tiến trình Node tách khỏi lifecycle của request.
- Giữ `modules/<m>/` cho domain và server, `modules/<m>/ui/` cho UI, query options và mutation của feature. Logic thuần chia sẻ nằm ở layer được phép. Không cho module import ngược entry hay route tree. Giữ `lib/` và `components/` trống.
- Giữ handler HTTP trung lập tại `app/api/**/handler.ts` trong giai đoạn song song. Tách bảng đăng ký ra khỏi file route của Next. Có thể giữ thư mục handler và CSS cũ sau khi gỡ Next để giảm xung đột upstream. Chỉ còn Start sở hữu routing.
- Giữ schema, định dạng cookie, URL public, REST/SDK, định dạng hàng đợi offline, CRDT của Yjs và giao thức realtime. Tách mọi thay đổi phá tương thích dữ liệu thành dự án riêng.

## Quyền quản lý dữ liệu

| Loại dữ liệu                         | Chủ sở hữu và quy tắc                                                                                                                                                    |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Session và quyền                     | Server xác thực từng request. Route context chỉ phục vụ điều hướng và hiển thị.                                                                                          |
| Dữ liệu cần cho lần render đầu       | Loader gọi server function có kiểm tra quyền, dùng query options chung khi có cache. SSR tạo QueryClient theo request, hydrate một lần.                                  |
| Đọc theo interaction                 | Query qua HTTP client hiện có hoặc server function. Dùng enabled cho modal, signal để hủy, phân trang theo cursor khi phù hợp.                                           |
| Ghi                                  | useMutation gọi API hiện có hoặc POST server function. Dùng dữ liệu trả về để cập nhật cache hoặc invalidate đúng key. Chỉ invalidate Router khi route context cũng đổi. |
| Tài liệu đang sửa, presence, đồng bộ | Yjs, live events, offline queue hiện có. Query chỉ nhận snapshot hoặc invalidation đã kiểm tra version.                                                                  |
| Dữ liệu cấm lưu                      | Bỏ qua cache, preload, persistence và dehydration. Xóa state khi khóa lại hoặc mất quyền.                                                                                |

## Luồng dữ liệu

1. Request vào Node. Kiểm tra host, session, quyền và locale trước khi tạo nội dung riêng tư. Đường dẫn tĩnh, DAV, API và trang HTML có quy tắc khác nhau. Không cho SPA fallback nuốt 404 hoặc trả HTML cho file thiếu.
2. Router tạo context cho request. Loader có thể chạy trong browser khi điều hướng. Mọi truy cập DB đi qua server function hoặc API có kiểm tra quyền. Chỉ trả các trường client được phép đọc.
3. Loader cần dữ liệu trước khi render dùng query options chung với component. Nếu cần dữ liệu mới để quyết định quyền, kiểm tra trực tiếp ở server. Không tin dữ liệu stale trong Query. Đọc không phụ thuộc nhau chạy song song.
4. Query quản lý tuổi dữ liệu, refetch và dedupe cho resource được chọn. Điều chỉnh preloadStaleTime của Router khi Query đã kiểm soát freshness. Việc cập nhật URL không tự cấp phép đọc.
5. Mutation thành công trả resource đầy đủ thì cập nhật theo version. Nếu chỉ có xác nhận, invalidate nhóm key chính xác. Thay tài khoản cần hủy request, xóa dữ liệu, thay context, rồi khởi tạo phiên mới. Không giữ dữ liệu cũ trên màn hình trong lúc đổi quyền.

## Quy tắc cache và bảo mật

| Tình huống                                              | Cách xử lý                                                                                                                                                      | Kiểm chứng                                                              |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Hai request SSR cùng lúc                                | Một QueryClient cho mỗi request, không để trạng thái người dùng trong singleton server                                                                          | Render A và B xen kẽ, dò marker của người còn lại trong HTML và payload |
| Workspace hoặc locale thay đổi                          | Key chứa phạm vi phù hợp, ví dụ [accountId, workspaceId, 'page', pageId, locale, window]. Không gắn token vào key                                               | Response A đến sau B không ghi vào B                                    |
| Journal, page được bảo vệ hoặc khóa, row không rõ quyền | Áp dụng pageCachePolicy và recordCachePolicy trước khi giữ dữ liệu. Với none, chỉ giữ state tối thiểu khi đang xem. Không dùng gcTime bằng 0 làm cơ chế bảo mật | Prefetch, Back, relock và logout không tiết lộ dữ liệu                  |
| E2EE, workflow, DB lớn                                  | Memory theo policy. Không ghi plaintext E2EE vào storage, SSR payload hoặc debug logs                                                                           | Kiểm tra sessionStorage, IndexedDB, Cache Storage và nội dung route     |
| Cho phép lưu trong tab                                  | Chỉ persist theo allowlist, kiểm tra version, chủ sở hữu và hạn. Tách khỏi bản offline người dùng chủ động tạo                                                  | Reload tab, chuyển user và xóa quyền đều đúng                           |
| Mutation khi mất mạng                                   | Offline queue cũ là nơi duy nhất quản lý replay. Không tự retry mutation chưa có idempotency                                                                    | Mất mạng sau khi server commit, reconnect và so sánh số bản ghi         |

## Ranh giới code và đồng bộ upstream

- Lấy [quy tắc module](../../architecture/modules.md) làm chuẩn. Khi chuyển file upstream, cập nhật `.claude/skills/sync-upstream/modules.json`. Khi trích export cập nhật `redirects.json`. Khi viết lại declaration cập nhật `rewrites.json` trong cùng commit.
- Test upstream sửa hoặc xóa cần ghi lý do vào rewrites và chạy `node .claude/skills/sync-upstream/upstream-tests.mjs --accept <file>` cho đúng file. Giữ test hành vi tương đương trước khi chấp nhận thay đổi.
- Dùng cache và transport theo feature. Tránh tạo một thư viện wrapper giả lập toàn bộ Next. Ưu tiên hàm thuần nhận Request, phản hồi bằng Response, giữ adapter tạm ở entry.
- Với UI cần DOM hoặc subscription, giữ integration trong hook chuyên trách. Không đổi tên hoặc bọc useEffect chỉ để qua lint. Không gom rewrite mọi effect của repo vào thay đổi framework.

## Tài liệu chính thức dùng để chốt API khi triển khai

- [Migration Next → Start](https://tanstack.com/start/latest/docs/framework/react/migrate-from-next-js) hướng dẫn đối chiếu hành vi và chạy hai ứng dụng.
- [Start + Query](https://tanstack.com/start/latest/docs/framework/react/guide/tanstack-query) mô tả SSR, hydration và invalidation.
- [Server functions](https://tanstack.com/start/latest/docs/framework/react/guide/server-functions) và [Server routes](https://tanstack.com/start/latest/docs/framework/react/guide/server-routes) dùng cho hai kiểu giao tiếp.
- [Server entry](https://tanstack.com/start/latest/docs/framework/react/guide/server-entry-point), [middleware](https://tanstack.com/start/latest/docs/framework/react/guide/middleware) và [hosting](https://tanstack.com/start/latest/docs/framework/react/guide/hosting) dùng để thử adapter Node và request context.
