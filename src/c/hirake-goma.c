#include <pebble.h>

// Commands sent watch -> phone (must match values used in pkjs)
#define CMD_STATUS 0
#define CMD_LOCK   1
#define CMD_UNLOCK 2
#define CMD_TOGGLE 3

// Lock states received phone -> watch
#define ST_UNKNOWN  0
#define ST_LOCKED   1
#define ST_UNLOCKED 2
#define ST_MOVING   3

static Window *s_window;
static TextLayer *s_status_layer;
static TextLayer *s_battery_layer;
static TextLayer *s_hint_layer;

static char s_battery_text[16];

static void send_command(uint8_t cmd) {
  DictionaryIterator *iter;
  AppMessageResult result = app_message_outbox_begin(&iter);
  if (result != APP_MSG_OK) {
    text_layer_set_text(s_status_layer, "BUSY");
    return;
  }
  dict_write_uint8(iter, MESSAGE_KEY_Command, cmd);
  app_message_outbox_send();
}

static void set_status(int status) {
  switch (status) {
    case ST_LOCKED:
      text_layer_set_text(s_status_layer, "LOCKED");
      break;
    case ST_UNLOCKED:
      text_layer_set_text(s_status_layer, "UNLOCKED");
      break;
    case ST_MOVING:
      text_layer_set_text(s_status_layer, "...");
      break;
    default:
      text_layer_set_text(s_status_layer, "?");
      break;
  }
}

// --- Click handlers -------------------------------------------------------

static void select_click_handler(ClickRecognizerRef recognizer, void *context) {
  text_layer_set_text(s_status_layer, "...");
  send_command(CMD_TOGGLE);
}

static void select_long_click_handler(ClickRecognizerRef recognizer, void *context) {
  text_layer_set_text(s_status_layer, "...");
  send_command(CMD_STATUS);
}

static void up_click_handler(ClickRecognizerRef recognizer, void *context) {
  text_layer_set_text(s_status_layer, "...");
  send_command(CMD_LOCK);
}

static void down_click_handler(ClickRecognizerRef recognizer, void *context) {
  text_layer_set_text(s_status_layer, "...");
  send_command(CMD_UNLOCK);
}

static void click_config_provider(void *context) {
  window_single_click_subscribe(BUTTON_ID_SELECT, select_click_handler);
  window_long_click_subscribe(BUTTON_ID_SELECT, 0, select_long_click_handler, NULL);
  window_single_click_subscribe(BUTTON_ID_UP, up_click_handler);
  window_single_click_subscribe(BUTTON_ID_DOWN, down_click_handler);
}

// --- AppMessage -----------------------------------------------------------

static void inbox_received_callback(DictionaryIterator *iterator, void *context) {
  Tuple *status_t = dict_find(iterator, MESSAGE_KEY_Status);
  Tuple *battery_t = dict_find(iterator, MESSAGE_KEY_Battery);
  Tuple *error_t = dict_find(iterator, MESSAGE_KEY_ErrorMsg);

  if (error_t) {
    text_layer_set_text(s_status_layer, "ERROR");
    text_layer_set_text(s_battery_layer, error_t->value->cstring);
    vibes_short_pulse();
    return;
  }
  if (status_t) {
    set_status((int)status_t->value->int32);
    vibes_short_pulse();
  }
  if (battery_t) {
    snprintf(s_battery_text, sizeof(s_battery_text), "Battery %d%%",
             (int)battery_t->value->int32);
    text_layer_set_text(s_battery_layer, s_battery_text);
  }
}

static void inbox_dropped_callback(AppMessageResult reason, void *context) {
  text_layer_set_text(s_status_layer, "DROP");
}

static void outbox_failed_callback(DictionaryIterator *iterator,
                                   AppMessageResult reason, void *context) {
  text_layer_set_text(s_status_layer, "SEND ERR");
}

// --- Window ---------------------------------------------------------------

static void window_load(Window *window) {
  Layer *root = window_get_root_layer(window);
  GRect bounds = layer_get_bounds(root);

  s_status_layer = text_layer_create(
      GRect(0, (bounds.size.h / 2) - 36, bounds.size.w, 44));
  text_layer_set_font(s_status_layer,
                      fonts_get_system_font(FONT_KEY_GOTHIC_28_BOLD));
  text_layer_set_text_alignment(s_status_layer, GTextAlignmentCenter);
  text_layer_set_background_color(s_status_layer, GColorClear);
  text_layer_set_text(s_status_layer, "...");
  layer_add_child(root, text_layer_get_layer(s_status_layer));

  s_battery_layer = text_layer_create(
      GRect(0, (bounds.size.h / 2) + 8, bounds.size.w, 24));
  text_layer_set_font(s_battery_layer,
                      fonts_get_system_font(FONT_KEY_GOTHIC_18));
  text_layer_set_text_alignment(s_battery_layer, GTextAlignmentCenter);
  text_layer_set_background_color(s_battery_layer, GColorClear);
  text_layer_set_text(s_battery_layer, "");
  layer_add_child(root, text_layer_get_layer(s_battery_layer));

  s_hint_layer = text_layer_create(GRect(0, bounds.size.h - 24, bounds.size.w, 22));
  text_layer_set_font(s_hint_layer, fonts_get_system_font(FONT_KEY_GOTHIC_14));
  text_layer_set_text_alignment(s_hint_layer, GTextAlignmentCenter);
  text_layer_set_background_color(s_hint_layer, GColorClear);
  text_layer_set_text(s_hint_layer, "U:Lock  Sel:Toggle  D:Unlock");
  layer_add_child(root, text_layer_get_layer(s_hint_layer));
}

static void window_unload(Window *window) {
  text_layer_destroy(s_status_layer);
  text_layer_destroy(s_battery_layer);
  text_layer_destroy(s_hint_layer);
}

// --- App lifecycle --------------------------------------------------------

static void init(void) {
  s_window = window_create();
  window_set_click_config_provider(s_window, click_config_provider);
  window_set_window_handlers(s_window, (WindowHandlers){
                                           .load = window_load,
                                           .unload = window_unload,
                                       });
  window_stack_push(s_window, true);

  app_message_register_inbox_received(inbox_received_callback);
  app_message_register_inbox_dropped(inbox_dropped_callback);
  app_message_register_outbox_failed(outbox_failed_callback);
  app_message_open(256, 256);
}

static void deinit(void) {
  window_destroy(s_window);
}

int main(void) {
  init();
  app_event_loop();
  deinit();
}
