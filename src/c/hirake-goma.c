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
#define ST_PENDING  4  // watch-only: status requested, not received yet

// --- Lock list (shared) ---------------------------------------------------

static char s_lock_names[MAX_LOCKS][NAME_LEN];
static int s_lock_count = 0;
static bool s_list_received = false; // false until the phone sends the lock list
static bool s_list_icons = true;     // padlock glyphs in the lock list (setting)

#define PERSIST_KEY_LIST_ICONS 1
static int s_lock_status[MAX_LOCKS];   // ST_* per lock (0 = ST_UNKNOWN)
static int s_lock_battery[MAX_LOCKS];  // 0-100, or -1 if unknown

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
static BitmapLayer *s_icon_layer;
static Layer *s_battery_bar_layer;
static ActionBarLayer *s_action_bar;
static GBitmap *s_icon_closed;
static GBitmap *s_icon_open;
static GBitmap *s_ab_lock;
static GBitmap *s_ab_unlock;
static GBitmap *s_ab_refresh;
static char s_battery_text[16];
static int s_battery_pct = -1;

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

static GColor status_bg_color(int status) {
#if defined(PBL_COLOR)
  switch (status) {
    case ST_LOCKED:   return GColorJaegerGreen;
    case ST_UNLOCKED: return GColorChromeYellow;
    case ST_MOVING:   return GColorDarkGray;
    default:          return GColorDarkGray;
  }
#else
  return GColorBlack;
#endif
}

static void battery_bar_update(Layer *layer, GContext *ctx) {
  if (s_battery_pct < 0) { return; }
  GRect b = layer_get_bounds(layer);
  int bw = 64;
  if (bw > b.size.w - 8) { bw = b.size.w - 8; }
  int bh = 10;
  int x = (b.size.w - bw) / 2;
  int y = (b.size.h - bh) / 2;
  GRect outline = GRect(x, y, bw, bh);
  graphics_context_set_stroke_color(ctx, GColorWhite);
  graphics_draw_round_rect(ctx, outline, 2);
  int inner = (bw - 4) * s_battery_pct / 100;
  graphics_context_set_fill_color(ctx, GColorWhite);
  graphics_fill_rect(ctx, GRect(x + 2, y + 2, inner, bh - 4), 0, GCornerNone);
}

// Update the status word, icon, and background colour for a lock state.
static void control_set_status(int status) {
  if (s_control_window) {
    window_set_background_color(s_control_window, status_bg_color(status));
  }
  if (s_status_layer) {
    switch (status) {
      case ST_LOCKED:   text_layer_set_text(s_status_layer, "LOCKED"); break;
      case ST_UNLOCKED: text_layer_set_text(s_status_layer, "UNLOCKED"); break;
      case ST_MOVING:   text_layer_set_text(s_status_layer, "..."); break;
      default:          text_layer_set_text(s_status_layer, "?"); break;
    }
  }
  if (s_icon_layer) {
    bitmap_layer_set_bitmap(s_icon_layer,
                            (status == ST_UNLOCKED) ? s_icon_open : s_icon_closed);
    layer_set_hidden(bitmap_layer_get_layer(s_icon_layer), status == ST_MOVING);
  }
}

static void up_click_handler(ClickRecognizerRef recognizer, void *context) {
  text_layer_set_text(s_status_layer, "...");
  send_command(CMD_UNLOCK, s_selected_index);
}

static void select_click_handler(ClickRecognizerRef recognizer, void *context) {
  text_layer_set_text(s_status_layer, "...");
  send_command(CMD_STATUS, s_selected_index); // refresh
}

static void down_click_handler(ClickRecognizerRef recognizer, void *context) {
  text_layer_set_text(s_status_layer, "...");
  send_command(CMD_LOCK, s_selected_index);
}

static void control_click_config_provider(void *context) {
  window_single_click_subscribe(BUTTON_ID_UP, up_click_handler);
  window_single_click_subscribe(BUTTON_ID_SELECT, select_click_handler);
  window_single_click_subscribe(BUTTON_ID_DOWN, down_click_handler);
}

static void control_window_load(Window *window) {
  Layer *root = window_get_root_layer(window);
  GRect bounds = layer_get_bounds(root);
  int w = bounds.size.w - ACTION_BAR_WIDTH; // content area left of the action bar
  int h = bounds.size.h;

  // Vertical layout. Rectangular screens keep the original fixed positions.
  // Round screens place everything by proportion so it stays inside the
  // circle and fills the taller display (Round 2 is 260x260).
#if defined(PBL_ROUND)
  int title_y = h * 12 / 100;
  int icon_y = h / 2 - 31 - h * 5 / 100;  // icon is 62 px tall, sits a bit above center
  int status_y = icon_y + 64;
  int bar_y = h * 78 / 100;
  int batt_y = bar_y + 14;
#else
  int title_y = 4;
  int icon_y = 32;
  int status_y = 96;
  int bar_y = h - 40;
  int batt_y = h - 26;
#endif

  window_set_background_color(window, status_bg_color(ST_UNKNOWN));

#if defined(PBL_ROUND)
  // The circle is narrow near the top: keep the title inside its chord at
  // this row (centred with the rest of the content) and ellipsize long names.
  int title_inset = bounds.size.w * 20 / 100;
  s_title_layer = text_layer_create(GRect(title_inset, title_y, w - 2 * title_inset, 24));
  text_layer_set_overflow_mode(s_title_layer, GTextOverflowModeTrailingEllipsis);
#else
  s_title_layer = text_layer_create(GRect(0, title_y, w, 24));
#endif
  text_layer_set_font(s_title_layer, fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD));
  text_layer_set_text_alignment(s_title_layer, GTextAlignmentCenter);
  text_layer_set_background_color(s_title_layer, GColorClear);
  text_layer_set_text_color(s_title_layer, GColorWhite);
  text_layer_set_text(s_title_layer,
      (s_selected_index < s_lock_count) ? s_lock_names[s_selected_index] : "");
  layer_add_child(root, text_layer_get_layer(s_title_layer));

  s_icon_closed = gbitmap_create_with_resource(RESOURCE_ID_IMAGE_LOCK_CLOSED);
  s_icon_open = gbitmap_create_with_resource(RESOURCE_ID_IMAGE_LOCK_OPEN);
  GRect icon_frame = GRect((w - 56) / 2, icon_y, 56, 62);
  s_icon_layer = bitmap_layer_create(icon_frame);
  bitmap_layer_set_compositing_mode(s_icon_layer, GCompOpSet);
  bitmap_layer_set_background_color(s_icon_layer, GColorClear);
  bitmap_layer_set_bitmap(s_icon_layer, s_icon_closed);
  layer_add_child(root, bitmap_layer_get_layer(s_icon_layer));

  s_status_layer = text_layer_create(GRect(0, status_y, w, 30));
  text_layer_set_font(s_status_layer, fonts_get_system_font(FONT_KEY_GOTHIC_24_BOLD));
  text_layer_set_text_alignment(s_status_layer, GTextAlignmentCenter);
  text_layer_set_background_color(s_status_layer, GColorClear);
  text_layer_set_text_color(s_status_layer, GColorWhite);
  text_layer_set_text(s_status_layer, "...");
  layer_add_child(root, text_layer_get_layer(s_status_layer));

  s_battery_bar_layer = layer_create(GRect(0, bar_y, w, 12));
  layer_set_update_proc(s_battery_bar_layer, battery_bar_update);
  layer_add_child(root, s_battery_bar_layer);

  s_battery_layer = text_layer_create(GRect(0, batt_y, w, 18));
  text_layer_set_font(s_battery_layer, fonts_get_system_font(FONT_KEY_GOTHIC_14));
  text_layer_set_text_alignment(s_battery_layer, GTextAlignmentCenter);
  text_layer_set_background_color(s_battery_layer, GColorClear);
  text_layer_set_text_color(s_battery_layer, GColorWhite);
  text_layer_set_text(s_battery_layer, "");
  layer_add_child(root, text_layer_get_layer(s_battery_layer));

  // Action bar: Up=Unlock, Select=Refresh, Down=Lock.
  s_ab_lock = gbitmap_create_with_resource(RESOURCE_ID_IMAGE_AB_LOCK);
  s_ab_unlock = gbitmap_create_with_resource(RESOURCE_ID_IMAGE_AB_UNLOCK);
  s_ab_refresh = gbitmap_create_with_resource(RESOURCE_ID_IMAGE_AB_REFRESH);
  s_action_bar = action_bar_layer_create();
  action_bar_layer_set_background_color(s_action_bar, GColorBlack);
  action_bar_layer_set_icon(s_action_bar, BUTTON_ID_UP, s_ab_unlock);
  action_bar_layer_set_icon(s_action_bar, BUTTON_ID_SELECT, s_ab_refresh);
  action_bar_layer_set_icon(s_action_bar, BUTTON_ID_DOWN, s_ab_lock);
  action_bar_layer_set_click_config_provider(s_action_bar, control_click_config_provider);
  action_bar_layer_add_to_window(s_action_bar, window);
}

static void control_window_appear(Window *window) {
  // Fetch the current state of the selected lock.
  send_command(CMD_STATUS, s_selected_index);
}

static void control_window_unload(Window *window) {
  text_layer_destroy(s_title_layer);
  text_layer_destroy(s_status_layer);
  text_layer_destroy(s_battery_layer);
  layer_destroy(s_battery_bar_layer);
  bitmap_layer_destroy(s_icon_layer);
  action_bar_layer_destroy(s_action_bar);
  gbitmap_destroy(s_icon_closed);
  gbitmap_destroy(s_icon_open);
  gbitmap_destroy(s_ab_lock);
  gbitmap_destroy(s_ab_unlock);
  gbitmap_destroy(s_ab_refresh);
  s_title_layer = NULL;
  s_status_layer = NULL;
  s_battery_layer = NULL;
  s_battery_bar_layer = NULL;
  s_icon_layer = NULL;
  s_action_bar = NULL;
  s_icon_closed = NULL;
  s_icon_open = NULL;
  s_ab_lock = NULL;
  s_ab_unlock = NULL;
  s_ab_refresh = NULL;
  s_battery_pct = -1;
  window_destroy(s_control_window);
  s_control_window = NULL;
}

static void push_control_window(int index) {
  s_selected_index = index;
  s_control_window = window_create();
  // Clicks are handled by the action bar (set up in control_window_load).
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

static const char *status_word(int status) {
  switch (status) {
    case ST_LOCKED:   return "Locked";
    case ST_UNLOCKED: return "Unlocked";
    case ST_MOVING:   return "...";
    case ST_PENDING:  return "Checking...";
    default:          return "";
  }
}

static GColor menu_status_color(int status, bool highlighted) {
#if defined(PBL_COLOR)
  if (!highlighted) {
    switch (status) {
      case ST_LOCKED:   return GColorJaegerGreen;
      case ST_UNLOCKED: return GColorOrange;
      default:          return GColorDarkGray;
    }
  }
#endif
  return highlighted ? GColorWhite : GColorBlack;
}

// A small battery glyph (outline + level fill + nub), vertically centered in
// `area`, so the percentage reads clearly as battery and not lock state.
static void draw_mini_battery(GContext *ctx, GRect area, int pct, GColor color) {
  int bw = 13, bh = 8;
  int x = area.origin.x;
  int y = area.origin.y + (area.size.h - bh) / 2;
  graphics_context_set_stroke_color(ctx, color);
  graphics_draw_rect(ctx, GRect(x, y, bw, bh));
  graphics_context_set_fill_color(ctx, color);
  graphics_fill_rect(ctx, GRect(x + bw, y + 2, 2, bh - 4), 0, GCornerNone); // nub
  int fill = (bw - 2) * pct / 100;
  graphics_fill_rect(ctx, GRect(x + 1, y + 1, fill, bh - 2), 0, GCornerNone);
}

// A padlock glyph next to each lock in the list, so the state reads at a
// glance: closed when locked, open when unlocked (green / orange on colour
// screens). Optional via the "Lock icons in list" setting; on by default.
static bool padlock_known(int status) {
  return status == ST_LOCKED || status == ST_UNLOCKED;
}

// Height of the glyph for a body `w` px wide.
static int padlock_height(int w) {
  return w / 4 + (w * 10 / 16) / 2 + w / 4 + w * 11 / 16;
}

// Draw a padlock `w` px wide with its top-left at `origin`. `bg` punches the
// keyhole. Draws nothing for states other than locked/unlocked.
static void draw_padlock(GContext *ctx, GPoint origin, int w, int status,
                         GColor fg, GColor bg) {
  if (!padlock_known(status)) { return; }
  bool open = status == ST_UNLOCKED;
  GColor color = PBL_IF_COLOR_ELSE(open ? GColorOrange : GColorJaegerGreen, fg);
  int d = w * 10 / 16;              // shackle diameter
  int lift = w / 4;                 // how far an open shackle rises
  int leg = w / 4;
  int body_top = origin.y + lift + d / 2 + leg;
  int body_h = w * 11 / 16;
  int arc_top = origin.y + (open ? 0 : lift);
  int lx = origin.x + (w - d) / 2;  // shackle left edge
  int rx = lx + d - 1;              // shackle right edge
  int sw = w >= 14 ? 2 : 1;

  graphics_context_set_stroke_color(ctx, color);
  graphics_context_set_stroke_width(ctx, sw);
  graphics_draw_arc(ctx, GRect(lx, arc_top, d, d), GOvalScaleModeFitCircle,
                    DEG_TO_TRIGANGLE(270), DEG_TO_TRIGANGLE(450));
  int legs_from = arc_top + d / 2;
  graphics_draw_line(ctx, GPoint(lx, legs_from), GPoint(lx, body_top));
  // Closed: the right leg goes into the body. Open: it stops short.
  graphics_draw_line(ctx, GPoint(rx, legs_from),
                     GPoint(rx, open ? legs_from + leg / 2 : body_top));
  graphics_context_set_stroke_width(ctx, 1);

  graphics_context_set_fill_color(ctx, color);
  graphics_fill_rect(ctx, GRect(origin.x, body_top, w, body_h), w / 8, GCornersAll);
  if (w >= 12) {
    graphics_context_set_fill_color(ctx, bg);
    graphics_fill_rect(ctx, GRect(origin.x + w / 2 - 1, body_top + body_h / 2 - 2, 2, 4),
                       0, GCornerNone);
  }
}

// With no locks, the single row fills the screen to explain what to do.
// Round screens: the focused row is centered and tall, so center the text in
// it. The focused row shows the name plus "status  [batt] NN%"; the other rows
// are short and show only the name.
static int16_t menu_get_cell_height(MenuLayer *menu_layer, MenuIndex *cell_index,
                                    void *data) {
  if (s_lock_count == 0) {
    return layer_get_bounds(menu_layer_get_layer(menu_layer)).size.h;
  }
#if defined(PBL_ROUND)
  return menu_layer_is_index_selected(menu_layer, cell_index)
             ? MENU_CELL_ROUND_FOCUSED_TALL_CELL_HEIGHT
             : MENU_CELL_ROUND_UNFOCUSED_SHORT_CELL_HEIGHT;
#else
  // The SDK's default basic cell height on each screen size.
  return PBL_DISPLAY_WIDTH >= 200 ? 61 : 44;
#endif
}

// Empty state: "Loading..." until the phone answers, then a short guide to
// adding locks from the phone, centered on the screen.
static void menu_draw_empty(GContext *ctx, const Layer *cell_layer) {
  GRect b = layer_get_bounds(cell_layer);
  GColor fg = menu_cell_layer_is_highlighted(cell_layer) ? GColorWhite : GColorBlack;
  GFont title_font = fonts_get_system_font(FONT_KEY_GOTHIC_24_BOLD);
  GFont body_font = fonts_get_system_font(FONT_KEY_GOTHIC_18);
  int inset = PBL_IF_ROUND_ELSE(b.size.w * 12 / 100, 6);
  int text_w = b.size.w - 2 * inset;
  graphics_context_set_text_color(ctx, fg);

  if (!s_list_received) {
    graphics_draw_text(ctx, "Loading...", title_font,
                       GRect(inset, (b.size.h - 30) / 2, text_w, 30),
                       GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
    return;
  }

  const char *title = "No locks yet";
  const char *body = "On your phone, open the Pebble app, go to Hirake Goma "
                     "and tap Settings to add your SESAME locks.";
  GRect probe = GRect(0, 0, text_w, b.size.h);
  int body_h = graphics_text_layout_get_content_size(body, body_font, probe,
                   GTextOverflowModeWordWrap, GTextAlignmentCenter).h;
  const int title_h = 30;
  int top = (b.size.h - (title_h + body_h)) / 2 - 4;
  graphics_draw_text(ctx, title, title_font, GRect(inset, top, text_w, title_h),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
  graphics_draw_text(ctx, body, body_font, GRect(inset, top + title_h, text_w, body_h + 4),
                     GTextOverflowModeWordWrap, GTextAlignmentCenter, NULL);
}

#if defined(PBL_ROUND)

// The lock name centered in the row, with the padlock glyph (`glyph_w` wide)
// to its left; the pair is centered together.
static void draw_round_name(GContext *ctx, GRect b, int row, int y, int glyph_w,
                            GColor fg, GColor bg) {
  GFont name_font = fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD);
  const int inset = 8, gap = 5;
  bool glyph = s_list_icons && padlock_known(s_lock_status[row]);
  int avail = b.size.w - 2 * inset - (glyph ? glyph_w + gap : 0);
  int name_w = graphics_text_layout_get_content_size(s_lock_names[row], name_font,
                   GRect(0, 0, avail, 22), GTextOverflowModeTrailingEllipsis,
                   GTextAlignmentLeft).w;
  if (name_w > avail) { name_w = avail; }
  int total = name_w + (glyph ? glyph_w + gap : 0);
  int x = (b.size.w - total) / 2;
  if (glyph) {
    // Center the glyph on the text's x-height band (Gothic 18 sits low).
    int gh = padlock_height(glyph_w);
    draw_padlock(ctx, GPoint(x, y + 14 - gh / 2), glyph_w, s_lock_status[row], fg, bg);
    x += glyph_w + gap;
  }
  graphics_context_set_text_color(ctx, fg);
  graphics_draw_text(ctx, s_lock_names[row], name_font, GRect(x, y, name_w + 2, 22),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
}

static void menu_draw_row_round(GContext *ctx, const Layer *cell_layer, int row) {
  GRect b = layer_get_bounds(cell_layer);
  bool hl = menu_cell_layer_is_highlighted(cell_layer);
  GColor fg = hl ? GColorWhite : GColorBlack;
  GFont sub_font = fonts_get_system_font(FONT_KEY_GOTHIC_14);
  const int inset = 8;
  int text_w = b.size.w - 2 * inset;

  if (!hl) {
    draw_round_name(ctx, b, row, (b.size.h - 22) / 2 - 2, 12, fg, GColorWhite);
    return;
  }

  const char *word = status_word(s_lock_status[row]);
  bool has_batt = s_lock_battery[row] >= 0 && s_lock_battery[row] <= 100;
  bool has_sub = word[0] != '\0' || has_batt;

  // Name (22) + subtitle (18) centered together; the name alone if no subtitle.
  int top = (b.size.h - (has_sub ? 40 : 22)) / 2 - 2;
  draw_round_name(ctx, b, row, top, 14, fg, GColorBlack);
  if (!has_sub) { return; }

  // Subtitle: status word, then (if known) a battery glyph and percentage,
  // measured so the whole group is centered.
  char pct[8] = "";
  if (has_batt) { snprintf(pct, sizeof(pct), "%d%%", s_lock_battery[row]); }
  GRect probe = GRect(0, 0, text_w, 18);
  int word_w = graphics_text_layout_get_content_size(word, sub_font, probe,
                   GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft).w;
  int pct_w = has_batt ? graphics_text_layout_get_content_size(pct, sub_font, probe,
                   GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft).w : 0;
  const int gap = 6, batt_w = 16;
  int total = word_w + (has_batt ? gap + batt_w + 2 + pct_w : 0);
  int x = (b.size.w - total) / 2;
  int y = top + 22;

  graphics_context_set_text_color(ctx, menu_status_color(s_lock_status[row], hl));
  graphics_draw_text(ctx, word, sub_font, GRect(x, y, word_w + 2, 18),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
  if (has_batt) {
    x += word_w + gap;
    draw_mini_battery(ctx, GRect(x, y, batt_w, 18), s_lock_battery[row], fg);
    x += batt_w + 2;
    graphics_context_set_text_color(ctx, fg);
    graphics_draw_text(ctx, pct, sub_font, GRect(x, y, pct_w + 2, 18),
                       GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
  }
}
#endif

static void menu_draw_row(GContext *ctx, const Layer *cell_layer,
                          MenuIndex *cell_index, void *data) {
  if (s_lock_count == 0) {
    menu_draw_empty(ctx, cell_layer);
    return;
  }
  int row = cell_index->row;
#if defined(PBL_ROUND)
  menu_draw_row_round(ctx, cell_layer, row);
  return;
#endif
  GRect b = layer_get_bounds(cell_layer);
  bool hl = menu_cell_layer_is_highlighted(cell_layer);
  GColor fg = hl ? GColorWhite : GColorBlack;

  // Optional padlock column on the left, vertically centered in the row;
  // smaller on the 144 px screens to leave room for the name.
  int left = 5;
  if (s_list_icons) {
    const int glyph_w = PBL_DISPLAY_WIDTH >= 200 ? 16 : 12;
    const int glyph_x = PBL_DISPLAY_WIDTH >= 200 ? 7 : 5;
    draw_padlock(ctx, GPoint(glyph_x, (b.size.h - padlock_height(glyph_w)) / 2), glyph_w,
                 s_lock_status[row], fg, hl ? GColorBlack : GColorWhite);
    left = glyph_x + glyph_w + (PBL_DISPLAY_WIDTH >= 200 ? 8 : 5);
  }
  const int right_reserve = 68; // room for "NN% [batt]" on the subtitle line
  // Name (22) + subtitle (18) block, vertically centered in taller rows.
  const int top = (b.size.h - 44) / 2;

  // Lock name gets the whole top line (the battery no longer shares it).
  graphics_context_set_text_color(ctx, fg);
  graphics_draw_text(ctx, s_lock_names[row],
                     fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD),
                     GRect(left, top, b.size.w - left - 4, 22),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);

  // Subtitle line: status word on the left, battery indicator on the right.
  graphics_context_set_text_color(ctx, menu_status_color(s_lock_status[row], hl));
  graphics_draw_text(ctx, status_word(s_lock_status[row]),
                     fonts_get_system_font(FONT_KEY_GOTHIC_14),
                     GRect(left, top + 22, b.size.w - right_reserve - left, 18),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);

  if (s_lock_battery[row] >= 0 && s_lock_battery[row] <= 100) {
    int icon_w = 16;
    int icon_x = b.size.w - 4 - icon_w;
    draw_mini_battery(ctx, GRect(icon_x, top + 22, icon_w, 18), s_lock_battery[row], fg);
    char pct[8];
    snprintf(pct, sizeof(pct), "%d%%", s_lock_battery[row]);
    graphics_context_set_text_color(ctx, fg);
    graphics_draw_text(ctx, pct, fonts_get_system_font(FONT_KEY_GOTHIC_14),
                       GRect(icon_x - 4 - 40, top + 22, 40, 18),
                       GTextOverflowModeTrailingEllipsis, GTextAlignmentRight, NULL);
  }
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
                                                  .get_cell_height = menu_get_cell_height,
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

  int pin_title_y = PBL_IF_ROUND_ELSE(bounds.size.h * 18 / 100, 18);
  int pin_hint_y = PBL_IF_ROUND_ELSE(bounds.size.h * 74 / 100, bounds.size.h - 24);

  s_pin_title_layer = text_layer_create(GRect(0, pin_title_y, bounds.size.w, 24));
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

  s_pin_hint_layer = text_layer_create(GRect(0, pin_hint_y, bounds.size.w, 22));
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
  Tuple *statuses_t = dict_find(iterator, MESSAGE_KEY_LockStatuses);
  Tuple *batteries_t = dict_find(iterator, MESSAGE_KEY_LockBatteries);
  Tuple *status_t = dict_find(iterator, MESSAGE_KEY_Status);
  Tuple *battery_t = dict_find(iterator, MESSAGE_KEY_Battery);
  Tuple *index_t = dict_find(iterator, MESSAGE_KEY_Index);
  Tuple *error_t = dict_find(iterator, MESSAGE_KEY_ErrorMsg);
  Tuple *icons_t = dict_find(iterator, MESSAGE_KEY_ListIcons);

  // Display setting: keep it on the watch so the list draws right at launch.
  if (icons_t) {
    s_list_icons = icons_t->value->int32 != 0;
    persist_write_bool(PERSIST_KEY_LIST_ICONS, s_list_icons);
    if (s_menu_layer) { menu_layer_reload_data(s_menu_layer); }
  }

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
    // Status and battery are kept per row. If a row now holds a different
    // lock (settings changed or reordered the list), its old reading belongs
    // to the previous lock, so drop it rather than show a stale padlock.
    char old_names[MAX_LOCKS][NAME_LEN];
    int old_count = s_lock_count;
    memcpy(old_names, s_lock_names, sizeof(old_names));

    s_lock_count = count;
    s_list_received = true;

    // Names arrive newline-separated; split into the fixed array.
    parse_lock_names(names_t ? names_t->value->cstring : NULL, count);
    for (int i = 0; i < MAX_LOCKS; i++) {
      if (i >= count || i >= old_count || strcmp(old_names[i], s_lock_names[i]) != 0) {
        s_lock_status[i] = ST_UNKNOWN;
        s_lock_battery[i] = -1;
      }
    }
    // Show "Checking..." for locks whose status hasn't arrived yet.
    for (int i = 0; i < count; i++) {
      if (s_lock_status[i] == ST_UNKNOWN) { s_lock_status[i] = ST_PENDING; }
    }
    if (s_menu_layer) {
      menu_layer_reload_data(s_menu_layer);
    }
  }

  // Per-lock statuses for the list (byte arrays, one entry per lock).
  if (statuses_t) {
    int n = statuses_t->length;
    if (n > MAX_LOCKS) { n = MAX_LOCKS; }
    for (int i = 0; i < n; i++) {
      s_lock_status[i] = statuses_t->value->data[i];
      if (batteries_t && i < (int)batteries_t->length) {
        int b = batteries_t->value->data[i];
        s_lock_battery[i] = (b > 100) ? -1 : b; // 255 sentinel = unknown
      }
    }
    if (s_menu_layer) {
      menu_layer_reload_data(s_menu_layer);
    }
  }

  // Status / error updates apply to the control window if it is open.
  if (error_t) {
    if (s_control_window) {
      window_set_background_color(s_control_window,
                                 PBL_IF_COLOR_ELSE(GColorRed, GColorBlack));
    }
    if (s_status_layer) { text_layer_set_text(s_status_layer, "ERROR"); }
    if (s_battery_layer) { text_layer_set_text(s_battery_layer, error_t->value->cstring); }
    s_battery_pct = -1;
    if (s_battery_bar_layer) { layer_mark_dirty(s_battery_bar_layer); }
    vibes_short_pulse();
    return;
  }
  int idx = index_t ? (int)index_t->value->int32 : -1;
  if (status_t) {
    int st = (int)status_t->value->int32;
    control_set_status(st);
    if (idx >= 0 && idx < MAX_LOCKS) { s_lock_status[idx] = st; }
    vibes_short_pulse();
  }
  if (battery_t) {
    s_battery_pct = (int)battery_t->value->int32;
    snprintf(s_battery_text, sizeof(s_battery_text), "%d%%", s_battery_pct);
    if (s_battery_layer) { text_layer_set_text(s_battery_layer, s_battery_text); }
    if (s_battery_bar_layer) { layer_mark_dirty(s_battery_bar_layer); }
    if (idx >= 0 && idx < MAX_LOCKS) { s_lock_battery[idx] = s_battery_pct; }
  }
  if ((status_t || battery_t) && s_menu_layer) {
    menu_layer_reload_data(s_menu_layer);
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
  if (persist_exists(PERSIST_KEY_LIST_ICONS)) {
    s_list_icons = persist_read_bool(PERSIST_KEY_LIST_ICONS);
  }
  for (int i = 0; i < MAX_LOCKS; i++) {
    s_lock_status[i] = ST_UNKNOWN;
    s_lock_battery[i] = -1;
  }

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
