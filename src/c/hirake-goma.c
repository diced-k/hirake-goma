#include <pebble.h>

#define MAX_LOCKS 5
#define NAME_LEN 32

// Commands sent watch -> phone (must match values used in pkjs).
#define CMD_STATUS 0
#define CMD_LOCK   1
#define CMD_UNLOCK 2
#define CMD_TOGGLE 3
#define CMD_LIST   4

// Lock states received phone -> watch.
#define ST_UNKNOWN  0
#define ST_LOCKED   1
#define ST_UNLOCKED 2
#define ST_MOVING   3

// --- Lock list (shared) ---------------------------------------------------

static char s_lock_names[MAX_LOCKS][NAME_LEN];
static int s_lock_count = 0;

// --- Menu window ----------------------------------------------------------

static Window *s_menu_window;
static MenuLayer *s_menu_layer;
static int s_selected_index = 0;

// --- PIN entry window -----------------------------------------------------

static Window *s_pin_window;
static TextLayer *s_pin_title_layer;
static TextLayer *s_pin_digits_layer;
static TextLayer *s_pin_hint_layer;
static int s_pin[4];
static int s_pin_pos;
static char s_pin_display[16];
static bool s_pin_window_shown;

// --- Control window -------------------------------------------------------

static Window *s_control_window;
static TextLayer *s_title_layer;
static TextLayer *s_status_layer;
static TextLayer *s_battery_layer;
static TextLayer *s_hint_layer;
static char s_battery_text[16];

static void send_command(uint8_t cmd, uint8_t index) {
  DictionaryIterator *iter;
  AppMessageResult result = app_message_outbox_begin(&iter);
  if (result != APP_MSG_OK) {
    return;
  }
  dict_write_uint8(iter, MESSAGE_KEY_Command, cmd);
  dict_write_uint8(iter, MESSAGE_KEY_Index, index);
  app_message_outbox_send();
}

static void request_lock_list(void) {
  DictionaryIterator *iter;
  if (app_message_outbox_begin(&iter) != APP_MSG_OK) {
    return;
  }
  dict_write_uint8(iter, MESSAGE_KEY_Command, CMD_LIST);
  app_message_outbox_send();
}

// --- Control window UI ----------------------------------------------------

static void control_set_status(int status) {
  if (!s_status_layer) { return; }
  switch (status) {
    case ST_LOCKED:   text_layer_set_text(s_status_layer, "LOCKED"); break;
    case ST_UNLOCKED: text_layer_set_text(s_status_layer, "UNLOCKED"); break;
    case ST_MOVING:   text_layer_set_text(s_status_layer, "..."); break;
    default:          text_layer_set_text(s_status_layer, "?"); break;
  }
}

static void select_click_handler(ClickRecognizerRef recognizer, void *context) {
  text_layer_set_text(s_status_layer, "...");
  send_command(CMD_TOGGLE, s_selected_index);
}

static void select_long_click_handler(ClickRecognizerRef recognizer, void *context) {
  text_layer_set_text(s_status_layer, "...");
  send_command(CMD_STATUS, s_selected_index);
}

static void up_click_handler(ClickRecognizerRef recognizer, void *context) {
  text_layer_set_text(s_status_layer, "...");
  send_command(CMD_LOCK, s_selected_index);
}

static void down_click_handler(ClickRecognizerRef recognizer, void *context) {
  text_layer_set_text(s_status_layer, "...");
  send_command(CMD_UNLOCK, s_selected_index);
}

static void control_click_config_provider(void *context) {
  window_single_click_subscribe(BUTTON_ID_SELECT, select_click_handler);
  window_long_click_subscribe(BUTTON_ID_SELECT, 0, select_long_click_handler, NULL);
  window_single_click_subscribe(BUTTON_ID_UP, up_click_handler);
  window_single_click_subscribe(BUTTON_ID_DOWN, down_click_handler);
}

static void control_window_load(Window *window) {
  Layer *root = window_get_root_layer(window);
  GRect bounds = layer_get_bounds(root);

  s_title_layer = text_layer_create(GRect(0, 6, bounds.size.w, 24));
  text_layer_set_font(s_title_layer, fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD));
  text_layer_set_text_alignment(s_title_layer, GTextAlignmentCenter);
  text_layer_set_background_color(s_title_layer, GColorClear);
  text_layer_set_text(s_title_layer,
      (s_selected_index < s_lock_count) ? s_lock_names[s_selected_index] : "");
  layer_add_child(root, text_layer_get_layer(s_title_layer));

  s_status_layer = text_layer_create(
      GRect(0, (bounds.size.h / 2) - 28, bounds.size.w, 44));
  text_layer_set_font(s_status_layer, fonts_get_system_font(FONT_KEY_GOTHIC_28_BOLD));
  text_layer_set_text_alignment(s_status_layer, GTextAlignmentCenter);
  text_layer_set_background_color(s_status_layer, GColorClear);
  text_layer_set_text(s_status_layer, "...");
  layer_add_child(root, text_layer_get_layer(s_status_layer));

  s_battery_layer = text_layer_create(
      GRect(0, (bounds.size.h / 2) + 18, bounds.size.w, 24));
  text_layer_set_font(s_battery_layer, fonts_get_system_font(FONT_KEY_GOTHIC_18));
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

static void control_window_appear(Window *window) {
  // Fetch the current state of the selected lock.
  send_command(CMD_STATUS, s_selected_index);
}

static void control_window_unload(Window *window) {
  text_layer_destroy(s_title_layer);
  text_layer_destroy(s_status_layer);
  text_layer_destroy(s_battery_layer);
  text_layer_destroy(s_hint_layer);
  s_title_layer = NULL;
  s_status_layer = NULL;
  s_battery_layer = NULL;
  s_hint_layer = NULL;
  window_destroy(s_control_window);
  s_control_window = NULL;
}

static void push_control_window(int index) {
  s_selected_index = index;
  s_control_window = window_create();
  window_set_click_config_provider(s_control_window, control_click_config_provider);
  window_set_window_handlers(s_control_window, (WindowHandlers){
                                                  .load = control_window_load,
                                                  .appear = control_window_appear,
                                                  .unload = control_window_unload,
                                              });
  window_stack_push(s_control_window, true);
}

// --- Menu window UI -------------------------------------------------------

static uint16_t menu_get_num_rows(MenuLayer *menu_layer, uint16_t section_index,
                                  void *data) {
  return (s_lock_count > 0) ? s_lock_count : 1;
}

static void menu_draw_row(GContext *ctx, const Layer *cell_layer,
                          MenuIndex *cell_index, void *data) {
  if (s_lock_count == 0) {
    menu_cell_basic_draw(ctx, cell_layer, "No locks", "Open Settings", NULL);
    return;
  }
  menu_cell_basic_draw(ctx, cell_layer, s_lock_names[cell_index->row], NULL, NULL);
}

static void menu_select(MenuLayer *menu_layer, MenuIndex *cell_index, void *data) {
  if (s_lock_count == 0) {
    return;
  }
  push_control_window(cell_index->row);
}

static void menu_window_load(Window *window) {
  Layer *root = window_get_root_layer(window);
  GRect bounds = layer_get_bounds(root);

  s_menu_layer = menu_layer_create(bounds);
  menu_layer_set_callbacks(s_menu_layer, NULL, (MenuLayerCallbacks){
                                                  .get_num_rows = menu_get_num_rows,
                                                  .draw_row = menu_draw_row,
                                                  .select_click = menu_select,
                                              });
  menu_layer_set_click_config_onto_window(s_menu_layer, window);
  layer_add_child(root, menu_layer_get_layer(s_menu_layer));
}

static void menu_window_appear(Window *window) {
  request_lock_list();
}

static void menu_window_unload(Window *window) {
  menu_layer_destroy(s_menu_layer);
}

// --- PIN entry window -----------------------------------------------------

static void send_pin(void) {
  DictionaryIterator *iter;
  if (app_message_outbox_begin(&iter) != APP_MSG_OK) { return; }
  char pin[5];
  for (int i = 0; i < 4; i++) { pin[i] = (char)('0' + s_pin[i]); }
  pin[4] = '\0';
  dict_write_cstring(iter, MESSAGE_KEY_Pin, pin);
  app_message_outbox_send();
}

static void pin_update_display(void) {
  char *p = s_pin_display;
  for (int i = 0; i < 4; i++) {
    if (i == s_pin_pos) {
      *p++ = '['; *p++ = (char)('0' + s_pin[i]); *p++ = ']';
    } else {
      *p++ = ' '; *p++ = (char)('0' + s_pin[i]); *p++ = ' ';
    }
  }
  *p = '\0';
  text_layer_set_text(s_pin_digits_layer, s_pin_display);
}

static void pin_reset(void) {
  for (int i = 0; i < 4; i++) { s_pin[i] = 0; }
  s_pin_pos = 0;
}

static void pin_up_handler(ClickRecognizerRef recognizer, void *context) {
  s_pin[s_pin_pos] = (s_pin[s_pin_pos] + 1) % 10;
  pin_update_display();
}

static void pin_down_handler(ClickRecognizerRef recognizer, void *context) {
  s_pin[s_pin_pos] = (s_pin[s_pin_pos] + 9) % 10;
  pin_update_display();
}

static void pin_select_handler(ClickRecognizerRef recognizer, void *context) {
  if (s_pin_pos < 3) {
    s_pin_pos++;
    pin_update_display();
  } else {
    text_layer_set_text(s_pin_title_layer, "Checking...");
    send_pin();
  }
}

static void pin_back_handler(ClickRecognizerRef recognizer, void *context) {
  if (s_pin_pos > 0) {
    s_pin_pos--;
    pin_update_display();
  } else {
    window_stack_pop(true);
  }
}

static void pin_click_config_provider(void *context) {
  window_single_click_subscribe(BUTTON_ID_UP, pin_up_handler);
  window_single_click_subscribe(BUTTON_ID_DOWN, pin_down_handler);
  window_single_click_subscribe(BUTTON_ID_SELECT, pin_select_handler);
  window_single_click_subscribe(BUTTON_ID_BACK, pin_back_handler);
}

static void pin_window_load(Window *window) {
  Layer *root = window_get_root_layer(window);
  GRect bounds = layer_get_bounds(root);

  s_pin_title_layer = text_layer_create(GRect(0, 18, bounds.size.w, 24));
  text_layer_set_font(s_pin_title_layer, fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD));
  text_layer_set_text_alignment(s_pin_title_layer, GTextAlignmentCenter);
  text_layer_set_background_color(s_pin_title_layer, GColorClear);
  text_layer_set_text(s_pin_title_layer, "Enter PIN");
  layer_add_child(root, text_layer_get_layer(s_pin_title_layer));

  s_pin_digits_layer = text_layer_create(
      GRect(0, (bounds.size.h / 2) - 20, bounds.size.w, 36));
  text_layer_set_font(s_pin_digits_layer, fonts_get_system_font(FONT_KEY_GOTHIC_28_BOLD));
  text_layer_set_text_alignment(s_pin_digits_layer, GTextAlignmentCenter);
  text_layer_set_background_color(s_pin_digits_layer, GColorClear);
  layer_add_child(root, text_layer_get_layer(s_pin_digits_layer));

  s_pin_hint_layer = text_layer_create(GRect(0, bounds.size.h - 24, bounds.size.w, 22));
  text_layer_set_font(s_pin_hint_layer, fonts_get_system_font(FONT_KEY_GOTHIC_14));
  text_layer_set_text_alignment(s_pin_hint_layer, GTextAlignmentCenter);
  text_layer_set_background_color(s_pin_hint_layer, GColorClear);
  text_layer_set_text(s_pin_hint_layer, "U/D:digit Sel:next");
  layer_add_child(root, text_layer_get_layer(s_pin_hint_layer));

  pin_update_display();
}

static void pin_window_unload(Window *window) {
  text_layer_destroy(s_pin_title_layer);
  text_layer_destroy(s_pin_digits_layer);
  text_layer_destroy(s_pin_hint_layer);
  s_pin_title_layer = NULL;
  s_pin_digits_layer = NULL;
  s_pin_hint_layer = NULL;
  window_destroy(s_pin_window);
  s_pin_window = NULL;
  s_pin_window_shown = false;
}

static void push_pin_window(void) {
  if (s_pin_window_shown) { return; }
  pin_reset();
  s_pin_window = window_create();
  window_set_click_config_provider(s_pin_window, pin_click_config_provider);
  window_set_window_handlers(s_pin_window, (WindowHandlers){
                                              .load = pin_window_load,
                                              .unload = pin_window_unload,
                                          });
  window_stack_push(s_pin_window, true);
  s_pin_window_shown = true;
}

static void pin_accepted(void) {
  if (s_pin_window_shown) { window_stack_remove(s_pin_window, true); }
}

static void pin_rejected(void) {
  pin_reset();
  if (s_pin_digits_layer) {
    text_layer_set_text(s_pin_title_layer, "Wrong PIN");
    pin_update_display();
  }
  vibes_double_pulse();
}

// --- AppMessage -----------------------------------------------------------

// Byte length of the UTF-8 character that starts with `c`. Lone continuation
// bytes / invalid leads count as 1 so parsing always makes progress.
static int utf8_char_len(unsigned char c) {
  if (c < 0x80) { return 1; }
  if ((c & 0xE0) == 0xC0) { return 2; }
  if ((c & 0xF0) == 0xE0) { return 3; }
  if ((c & 0xF8) == 0xF0) { return 4; }
  return 1;
}

// Parse newline-separated names into the fixed array. Names are copied a whole
// UTF-8 character at a time so a length cap never leaves a half-written
// multibyte sequence (which would render as garbage).
static void parse_lock_names(const char *names, int count) {
  for (int i = 0; i < MAX_LOCKS; i++) { s_lock_names[i][0] = '\0'; }
  if (!names) { return; }

  const char *p = names;
  int row = 0;
  int col = 0;
  while (*p && row < count) {
    if (*p == '\n') {
      s_lock_names[row][col] = '\0';
      row++;
      col = 0;
      p++;
      continue;
    }
    int clen = utf8_char_len((unsigned char)*p);
    bool fits = (col + clen <= NAME_LEN - 1);
    for (int k = 0; k < clen && *p && *p != '\n'; k++) {
      if (fits) { s_lock_names[row][col++] = *p; }
      p++;
    }
  }
  if (row < MAX_LOCKS) { s_lock_names[row][col] = '\0'; }
}

static void inbox_received_callback(DictionaryIterator *iterator, void *context) {
  Tuple *pin_req_t = dict_find(iterator, MESSAGE_KEY_PinRequired);
  Tuple *pin_res_t = dict_find(iterator, MESSAGE_KEY_PinResult);
  Tuple *count_t = dict_find(iterator, MESSAGE_KEY_LockCount);
  Tuple *names_t = dict_find(iterator, MESSAGE_KEY_LockNames);
  Tuple *status_t = dict_find(iterator, MESSAGE_KEY_Status);
  Tuple *battery_t = dict_find(iterator, MESSAGE_KEY_Battery);
  Tuple *error_t = dict_find(iterator, MESSAGE_KEY_ErrorMsg);

  // PIN handshake.
  if (pin_req_t) {
    push_pin_window();
    return;
  }
  if (pin_res_t) {
    if ((int)pin_res_t->value->int32 == 1) {
      pin_accepted();
    } else {
      pin_rejected();
    }
    return;
  }

  // Lock list update.
  if (count_t) {
    int count = (int)count_t->value->int32;
    if (count > MAX_LOCKS) { count = MAX_LOCKS; }
    s_lock_count = count;

    // Names arrive newline-separated; split into the fixed array.
    parse_lock_names(names_t ? names_t->value->cstring : NULL, count);
    if (s_menu_layer) {
      menu_layer_reload_data(s_menu_layer);
    }
  }

  // Status / error updates apply to the control window if it is open.
  if (error_t) {
    if (s_status_layer) {
      text_layer_set_text(s_status_layer, "ERROR");
      text_layer_set_text(s_battery_layer, error_t->value->cstring);
    }
    vibes_short_pulse();
    return;
  }
  if (status_t) {
    control_set_status((int)status_t->value->int32);
    vibes_short_pulse();
  }
  if (battery_t) {
    snprintf(s_battery_text, sizeof(s_battery_text), "Battery %d%%",
             (int)battery_t->value->int32);
    if (s_battery_layer) {
      text_layer_set_text(s_battery_layer, s_battery_text);
    }
  }
}

static void inbox_dropped_callback(AppMessageResult reason, void *context) {
  if (s_status_layer) {
    text_layer_set_text(s_status_layer, "DROP");
  }
}

static void outbox_failed_callback(DictionaryIterator *iterator,
                                   AppMessageResult reason, void *context) {
  if (s_status_layer) {
    text_layer_set_text(s_status_layer, "SEND ERR");
  }
}

// --- App lifecycle --------------------------------------------------------

static void init(void) {
  s_menu_window = window_create();
  window_set_window_handlers(s_menu_window, (WindowHandlers){
                                               .load = menu_window_load,
                                               .appear = menu_window_appear,
                                               .unload = menu_window_unload,
                                           });
  window_stack_push(s_menu_window, true);

  app_message_register_inbox_received(inbox_received_callback);
  app_message_register_inbox_dropped(inbox_dropped_callback);
  app_message_register_outbox_failed(outbox_failed_callback);
  app_message_open(256, 256);

  request_lock_list();
}

static void deinit(void) {
  window_destroy(s_menu_window);
}

int main(void) {
  init();
  app_event_loop();
  deinit();
}
