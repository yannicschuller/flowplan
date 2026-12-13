# Playwright Chromium · 102 spec

Số liệu bên dưới thuộc đợt chạy trước lần kiểm tra toàn bộ 681 file spec tại `129b7f43b`. Dữ liệu chi tiết của lần kiểm tra đó được lưu riêng.

[Kết quả migration](results.md)

Lượt chạy 77ea5b887 gồm 428 trường hợp, 314 đạt lần đầu, 1 đạt khi chạy lại, 0 lỗi, 113 bỏ qua. Mỗi trường hợp chỉ tính một lần. Desktop dùng 1440 × 1000, mobile mô phỏng 390 × 844 có touch. Tối đa một lần retry trên fixture riêng của mỗi worker. Đã bật locale test de và fr.

Số trong từng ô lần lượt là **đạt lần đầu / đạt khi thử lại / bỏ qua / lỗi**. Ca bỏ qua do điều kiện thiết bị, cấu hình, fixture hoặc tài nguyên không được tính là đã kiểm thử.

| Spec                                                                                                |        Desktop |         Mobile |
| --------------------------------------------------------------------------------------------------- | -------------: | -------------: |
| [account-create.spec.ts](../../../tests/browser/account-create.spec.ts)                             |  1 / 0 / 0 / 0 |  0 / 0 / 1 / 0 |
| [account-delete.spec.ts](../../../tests/browser/account-delete.spec.ts)                             |  3 / 0 / 0 / 0 |  0 / 0 / 3 / 0 |
| [admin-operations.spec.ts](../../../tests/browser/admin-operations.spec.ts)                         |  1 / 0 / 0 / 0 |  1 / 0 / 0 / 0 |
| [admin-push.spec.ts](../../../tests/browser/admin-push.spec.ts)                                     |  2 / 0 / 0 / 0 |  1 / 0 / 1 / 0 |
| [admin-workspaces.spec.ts](../../../tests/browser/admin-workspaces.spec.ts)                         |  1 / 0 / 1 / 0 |  1 / 0 / 1 / 0 |
| [ai-ask-panel.spec.ts](../../../tests/browser/ai-ask-panel.spec.ts)                                 |  2 / 0 / 1 / 0 |  2 / 0 / 1 / 0 |
| [ai-quota.spec.ts](../../../tests/browser/ai-quota.spec.ts)                                         |  2 / 0 / 0 / 0 |  0 / 0 / 2 / 0 |
| [auth-screens.spec.ts](../../../tests/browser/auth-screens.spec.ts)                                 |  4 / 0 / 0 / 0 |  2 / 0 / 2 / 0 |
| [brand-mark-loading.spec.ts](../../../tests/browser/brand-mark-loading.spec.ts)                     |  1 / 0 / 2 / 0 |  3 / 0 / 0 / 0 |
| [calendar-caldav.spec.ts](../../../tests/browser/calendar-caldav.spec.ts)                           |  1 / 0 / 0 / 0 |  0 / 0 / 1 / 0 |
| [calendar-touch.spec.ts](../../../tests/browser/calendar-touch.spec.ts)                             |  2 / 0 / 0 / 0 |  2 / 0 / 0 / 0 |
| [calendar-wizard.spec.ts](../../../tests/browser/calendar-wizard.spec.ts)                           |  3 / 0 / 0 / 0 |  1 / 0 / 2 / 0 |
| [catalogue-parts.spec.ts](../../../tests/browser/catalogue-parts.spec.ts)                           |  1 / 0 / 0 / 0 |  0 / 0 / 1 / 0 |
| [chat-channel-settings.spec.ts](../../../tests/browser/chat-channel-settings.spec.ts)               |  1 / 0 / 0 / 0 |  1 / 0 / 0 / 0 |
| [chat-typing.spec.ts](../../../tests/browser/chat-typing.spec.ts)                                   |  1 / 0 / 0 / 0 |  0 / 0 / 1 / 0 |
| [chat.spec.ts](../../../tests/browser/chat.spec.ts)                                                 |  1 / 0 / 0 / 0 |  0 / 0 / 1 / 0 |
| [command-palette.spec.ts](../../../tests/browser/command-palette.spec.ts)                           |  2 / 0 / 0 / 0 |  1 / 0 / 1 / 0 |
| [comment-edit.spec.ts](../../../tests/browser/comment-edit.spec.ts)                                 |  2 / 0 / 0 / 0 |  1 / 0 / 1 / 0 |
| [content-reports.spec.ts](../../../tests/browser/content-reports.spec.ts)                           |  1 / 0 / 0 / 0 |  1 / 0 / 0 / 0 |
| [database-cells-focus.spec.ts](../../../tests/browser/database-cells-focus.spec.ts)                 |  6 / 0 / 0 / 0 |  2 / 0 / 4 / 0 |
| [database-drop.spec.ts](../../../tests/browser/database-drop.spec.ts)                               |  2 / 1 / 1 / 0 |  2 / 0 / 2 / 0 |
| [database-phone.spec.ts](../../../tests/browser/database-phone.spec.ts)                             | 1 / 0 / 10 / 0 | 10 / 0 / 1 / 0 |
| [database-view-switch-click.spec.ts](../../../tests/browser/database-view-switch-click.spec.ts)     |  2 / 0 / 0 / 0 |  2 / 0 / 0 / 0 |
| [delete-account-focus.spec.ts](../../../tests/browser/delete-account-focus.spec.ts)                 |  2 / 0 / 0 / 0 |  2 / 0 / 0 / 0 |
| [directory-groups.spec.ts](../../../tests/browser/directory-groups.spec.ts)                         |  1 / 0 / 0 / 0 |  1 / 0 / 0 / 0 |
| [drawio-offline.spec.ts](../../../tests/browser/drawio-offline.spec.ts)                             |  0 / 0 / 1 / 0 |  0 / 0 / 1 / 0 |
| [editor-links.spec.ts](../../../tests/browser/editor-links.spec.ts)                                 |  1 / 0 / 0 / 0 |  1 / 0 / 0 / 0 |
| [error-details.spec.ts](../../../tests/browser/error-details.spec.ts)                               |  1 / 0 / 0 / 0 |  1 / 0 / 0 / 0 |
| [feedback.spec.ts](../../../tests/browser/feedback.spec.ts)                                         |  2 / 0 / 1 / 0 |  1 / 0 / 2 / 0 |
| [guest-comment-hydration.spec.ts](../../../tests/browser/guest-comment-hydration.spec.ts)           |  1 / 0 / 0 / 0 |  1 / 0 / 0 / 0 |
| [guest-live-editing.spec.ts](../../../tests/browser/guest-live-editing.spec.ts)                     |  1 / 0 / 0 / 0 |  1 / 0 / 0 / 0 |
| [history-nav.spec.ts](../../../tests/browser/history-nav.spec.ts)                                   |  2 / 0 / 0 / 0 |  0 / 0 / 2 / 0 |
| [inbox.spec.ts](../../../tests/browser/inbox.spec.ts)                                               |  2 / 0 / 1 / 0 |  3 / 0 / 0 / 0 |
| [invite-link-groups.spec.ts](../../../tests/browser/invite-link-groups.spec.ts)                     |  1 / 0 / 0 / 0 |  0 / 0 / 1 / 0 |
| [invite-links.spec.ts](../../../tests/browser/invite-links.spec.ts)                                 |  1 / 0 / 0 / 0 |  0 / 0 / 1 / 0 |
| [journal-extras.spec.ts](../../../tests/browser/journal-extras.spec.ts)                             |  1 / 0 / 0 / 0 |  1 / 0 / 0 / 0 |
| [journal.spec.ts](../../../tests/browser/journal.spec.ts)                                           |  2 / 0 / 0 / 0 |  2 / 0 / 0 / 0 |
| [live-editing.spec.ts](../../../tests/browser/live-editing.spec.ts)                                 |  1 / 0 / 0 / 0 |  0 / 0 / 1 / 0 |
| [local-auth.spec.ts](../../../tests/browser/local-auth.spec.ts)                                     |  2 / 0 / 1 / 0 |  1 / 0 / 2 / 0 |
| [media-reuse.spec.ts](../../../tests/browser/media-reuse.spec.ts)                                   |  2 / 0 / 0 / 0 |  1 / 0 / 1 / 0 |
| [meeting-block-ui.spec.ts](../../../tests/browser/meeting-block-ui.spec.ts)                         | 10 / 0 / 1 / 0 |  3 / 0 / 8 / 0 |
| [meeting-languages.spec.ts](../../../tests/browser/meeting-languages.spec.ts)                       |  1 / 0 / 0 / 0 |  1 / 0 / 0 / 0 |
| [meetings-settings-rollback.spec.ts](../../../tests/browser/meetings-settings-rollback.spec.ts)     |  1 / 0 / 0 / 0 |  1 / 0 / 0 / 0 |
| [mobile-drawer.spec.ts](../../../tests/browser/mobile-drawer.spec.ts)                               |  0 / 0 / 5 / 0 |  5 / 0 / 0 / 0 |
| [monitoring-tabs.spec.ts](../../../tests/browser/monitoring-tabs.spec.ts)                           |  1 / 0 / 0 / 0 |  1 / 0 / 0 / 0 |
| [my-tasks-move-journal.spec.ts](../../../tests/browser/my-tasks-move-journal.spec.ts)               |  1 / 0 / 0 / 0 |  1 / 0 / 0 / 0 |
| [my-tasks-target-journal.spec.ts](../../../tests/browser/my-tasks-target-journal.spec.ts)           |  1 / 0 / 0 / 0 |  1 / 0 / 0 / 0 |
| [my-tasks.spec.ts](../../../tests/browser/my-tasks.spec.ts)                                         |  4 / 0 / 0 / 0 |  4 / 0 / 0 / 0 |
| [notes-databases.spec.ts](../../../tests/browser/notes-databases.spec.ts)                           |  2 / 0 / 0 / 0 |  1 / 0 / 1 / 0 |
| [notification-settings.spec.ts](../../../tests/browser/notification-settings.spec.ts)               |  1 / 0 / 0 / 0 |  1 / 0 / 0 / 0 |
| [offline-app.spec.ts](../../../tests/browser/offline-app.spec.ts)                                   |  0 / 0 / 1 / 0 |  0 / 0 / 1 / 0 |
| [offline-create-copy.spec.ts](../../../tests/browser/offline-create-copy.spec.ts)                   |  0 / 0 / 1 / 0 |  0 / 0 / 1 / 0 |
| [offline-create-record.spec.ts](../../../tests/browser/offline-create-record.spec.ts)               |  2 / 0 / 0 / 0 |  1 / 0 / 1 / 0 |
| [offline-create.spec.ts](../../../tests/browser/offline-create.spec.ts)                             |  2 / 0 / 0 / 0 |  2 / 0 / 0 / 0 |
| [offline-database.spec.ts](../../../tests/browser/offline-database.spec.ts)                         |  1 / 0 / 0 / 0 |  1 / 0 / 0 / 0 |
| [offline-journal.spec.ts](../../../tests/browser/offline-journal.spec.ts)                           |  2 / 0 / 0 / 0 |  2 / 0 / 0 / 0 |
| [offline-keep.spec.ts](../../../tests/browser/offline-keep.spec.ts)                                 |  1 / 0 / 0 / 0 |  0 / 0 / 1 / 0 |
| [offline-page-indicator.spec.ts](../../../tests/browser/offline-page-indicator.spec.ts)             |  1 / 0 / 0 / 0 |  1 / 0 / 0 / 0 |
| [offline-status.spec.ts](../../../tests/browser/offline-status.spec.ts)                             |  1 / 0 / 0 / 0 |  1 / 0 / 0 / 0 |
| [offline-sync-status.spec.ts](../../../tests/browser/offline-sync-status.spec.ts)                   |  1 / 0 / 0 / 0 |  1 / 0 / 0 / 0 |
| [offline.spec.ts](../../../tests/browser/offline.spec.ts)                                           |  1 / 0 / 0 / 0 |  0 / 0 / 1 / 0 |
| [onboarding.spec.ts](../../../tests/browser/onboarding.spec.ts)                                     |  1 / 0 / 0 / 0 |  1 / 0 / 0 / 0 |
| [page-activity.spec.ts](../../../tests/browser/page-activity.spec.ts)                               |  1 / 0 / 0 / 0 |  1 / 0 / 0 / 0 |
| [page-share.spec.ts](../../../tests/browser/page-share.spec.ts)                                     |  0 / 0 / 1 / 0 |  0 / 0 / 1 / 0 |
| [page-switch.spec.ts](../../../tests/browser/page-switch.spec.ts)                                   |  1 / 0 / 0 / 0 |  1 / 0 / 0 / 0 |
| [pdf-annotate.spec.ts](../../../tests/browser/pdf-annotate.spec.ts)                                 |  3 / 0 / 1 / 0 |  1 / 0 / 3 / 0 |
| [pdf-viewer.spec.ts](../../../tests/browser/pdf-viewer.spec.ts)                                     |  1 / 0 / 0 / 0 |  1 / 0 / 0 / 0 |
| [public-embeds.spec.ts](../../../tests/browser/public-embeds.spec.ts)                               |  1 / 0 / 0 / 0 |  1 / 0 / 0 / 0 |
| [public-english-labels.spec.ts](../../../tests/browser/public-english-labels.spec.ts)               |  1 / 0 / 0 / 0 |  1 / 0 / 0 / 0 |
| [public-formulas.spec.ts](../../../tests/browser/public-formulas.spec.ts)                           |  1 / 0 / 0 / 0 |  1 / 0 / 0 / 0 |
| [public-guest-edits.spec.ts](../../../tests/browser/public-guest-edits.spec.ts)                     |  1 / 0 / 0 / 0 |  1 / 0 / 0 / 0 |
| [public-layouts.spec.ts](../../../tests/browser/public-layouts.spec.ts)                             |  1 / 0 / 0 / 0 |  1 / 0 / 0 / 0 |
| [public-navigation.spec.ts](../../../tests/browser/public-navigation.spec.ts)                       |  1 / 0 / 0 / 0 |  1 / 0 / 0 / 0 |
| [public-templates.spec.ts](../../../tests/browser/public-templates.spec.ts)                         |  1 / 0 / 0 / 0 |  1 / 0 / 0 / 0 |
| [publication-copy.spec.ts](../../../tests/browser/publication-copy.spec.ts)                         |  1 / 0 / 0 / 0 |  1 / 0 / 0 / 0 |
| [push-test.spec.ts](../../../tests/browser/push-test.spec.ts)                                       |  2 / 0 / 0 / 0 |  1 / 0 / 1 / 0 |
| [query-panels.spec.ts](../../../tests/browser/query-panels.spec.ts)                                 |  2 / 0 / 0 / 0 |  1 / 0 / 1 / 0 |
| [quick-capture.spec.ts](../../../tests/browser/quick-capture.spec.ts)                               |  1 / 0 / 0 / 0 |  1 / 0 / 0 / 0 |
| [record-quick-edits.spec.ts](../../../tests/browser/record-quick-edits.spec.ts)                     |  2 / 0 / 0 / 0 |  1 / 0 / 1 / 0 |
| [record-share.spec.ts](../../../tests/browser/record-share.spec.ts)                                 |  1 / 0 / 0 / 0 |  1 / 0 / 0 / 0 |
| [restarts.spec.ts](../../../tests/browser/restarts.spec.ts)                                         |  3 / 0 / 0 / 0 |  3 / 0 / 0 / 0 |
| [route-pending-first-paint.spec.ts](../../../tests/browser/route-pending-first-paint.spec.ts)       |  4 / 0 / 0 / 0 |  4 / 0 / 0 / 0 |
| [search-palette.spec.ts](../../../tests/browser/search-palette.spec.ts)                             |  1 / 0 / 0 / 0 |  1 / 0 / 0 / 0 |
| [search.spec.ts](../../../tests/browser/search.spec.ts)                                             |  2 / 0 / 0 / 0 |  1 / 0 / 1 / 0 |
| [security-incidents.spec.ts](../../../tests/browser/security-incidents.spec.ts)                     |  1 / 0 / 0 / 0 |  1 / 0 / 0 / 0 |
| [session-ended.spec.ts](../../../tests/browser/session-ended.spec.ts)                               |  1 / 0 / 0 / 0 |  1 / 0 / 0 / 0 |
| [settings-back-from-elsewhere.spec.ts](../../../tests/browser/settings-back-from-elsewhere.spec.ts) |  2 / 0 / 0 / 0 |  2 / 0 / 0 / 0 |
| [sheet-database-import.spec.ts](../../../tests/browser/sheet-database-import.spec.ts)               |  3 / 0 / 0 / 0 |  3 / 0 / 0 / 0 |
| [sidebar-offline-restart.spec.ts](../../../tests/browser/sidebar-offline-restart.spec.ts)           |  1 / 0 / 0 / 0 |  0 / 0 / 1 / 0 |
| [sprints.spec.ts](../../../tests/browser/sprints.spec.ts)                                           |  1 / 0 / 0 / 0 |  1 / 0 / 0 / 0 |
| [start-capture.spec.ts](../../../tests/browser/start-capture.spec.ts)                               |  0 / 0 / 4 / 0 |  4 / 0 / 0 / 0 |
| [start-workspace.spec.ts](../../../tests/browser/start-workspace.spec.ts)                           |  1 / 0 / 0 / 0 |  1 / 0 / 0 / 0 |
| [study-offline.spec.ts](../../../tests/browser/study-offline.spec.ts)                               |  2 / 0 / 0 / 0 |  2 / 0 / 0 / 0 |
| [study-optimize.spec.ts](../../../tests/browser/study-optimize.spec.ts)                             |  1 / 0 / 0 / 0 |  1 / 0 / 0 / 0 |
| [subspace-overview.spec.ts](../../../tests/browser/subspace-overview.spec.ts)                       |  1 / 0 / 0 / 0 |  1 / 0 / 0 / 0 |
| [ux-feel.spec.ts](../../../tests/browser/ux-feel.spec.ts)                                           |  5 / 0 / 0 / 0 |  4 / 0 / 1 / 0 |
| [version-history.spec.ts](../../../tests/browser/version-history.spec.ts)                           |  3 / 0 / 0 / 0 |  3 / 0 / 0 / 0 |
| [viewer-dialogs.spec.ts](../../../tests/browser/viewer-dialogs.spec.ts)                             |  4 / 0 / 0 / 0 |  0 / 0 / 4 / 0 |
| [whiteboard.spec.ts](../../../tests/browser/whiteboard.spec.ts)                                     |  7 / 0 / 2 / 0 |  5 / 0 / 4 / 0 |
| [workflow-picker-scroll.spec.ts](../../../tests/browser/workflow-picker-scroll.spec.ts)             |  1 / 0 / 0 / 0 |  0 / 0 / 1 / 0 |
| [workflows.spec.ts](../../../tests/browser/workflows.spec.ts)                                       |  9 / 0 / 1 / 0 |  3 / 0 / 7 / 0 |
| [workspace-live.spec.ts](../../../tests/browser/workspace-live.spec.ts)                             |  1 / 0 / 0 / 0 |  1 / 0 / 0 / 0 |

## Ca đã dùng retry trong lượt chung

- desktop · [database-drop.spec.ts dòng 87](../../../tests/browser/database-drop.spec.ts#L87) · two files dropped from the computer onto a gallery become two records (flaky)

- Ca kéo hai file vào Gallery cần retry vì test gửi sự kiện ngay khi thấy container chung của các view. Sau khi chờ tab Gallery có `aria-current="true"`, ca này đạt 10/10 lần chạy độc lập. Giữ nguyên kiểm tra nội dung drop hint và hai record được tạo.

## Ca chạy riêng sau lượt chung

| Spec                                                                        | Desktop | Điều kiện                                               |
| --------------------------------------------------------------------------- | ------- | ------------------------------------------------------- |
| [offline-app](../../../tests/browser/offline-app.spec.ts)                   | Đạt     | Instance mới, account đầu tiên, có danh mục asset       |
| [offline-create-copy](../../../tests/browser/offline-create-copy.spec.ts)   | Đạt     | Instance mới, cache thiếu file                          |
| [page-share](../../../tests/browser/page-share.spec.ts)                     | Đạt     | Hai account, email guest được xác minh trên fixture tạm |
| [e2ee](../../../tests/browser/e2ee.spec.ts)                                 | Đạt     | Data dir riêng cho E2EE, ngoài 428 ca                   |
| [page-to-record-flush](../../../tests/browser/page-to-record-flush.spec.ts) | Đạt     | Test mới, ngoài 428 ca                                  |
