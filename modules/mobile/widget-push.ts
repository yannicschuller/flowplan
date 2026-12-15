// Widget pushes (iOS 26 WidgetKit push updates) through the relay: the
// implementation is ./widget-push-flush.ts (re-exported here for its other
// callers); the push worker (modules/notifications/push.ts) imports the
// flush directly so it need not load ./mobile-devices.ts.
export {
  androidWidgetMessage,
  expandWidgetMarks,
  flushWidgetPushes,
  WIDGET_PUSH_DEBOUNCE_MS,
  WIDGET_PUSH_INTERVAL_ANDROID_MS,
  WIDGET_PUSH_INTERVAL_MS,
  widgetMessage,
  widgetPushWaiting,
} from "./widget-push-flush";
