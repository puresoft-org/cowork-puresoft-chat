// Puresoft Chat build 505681d8f5461296 1798714644716

// src/server-main.ts
import { execFile as execFile4 } from "node:child_process";
import { existsSync as existsSync2 } from "node:fs";
import { readFile as readFile3 } from "node:fs/promises";
import { homedir } from "node:os";
import { basename as basename2, dirname as dirname2, join as join3, resolve as resolve2 } from "node:path";
import { createInterface as createInterface2 } from "node:readline";
import { fileURLToPath } from "node:url";
import { promisify as promisify3 } from "node:util";

// src/broker.ts
import { spawn } from "node:child_process";
import { createHash as createHash3, randomBytes as randomBytes2, randomUUID as randomUUID4, timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod as chmod2, mkdir as mkdir2, open as open2, readFile as readFile2, stat as stat2, unlink as unlink2 } from "node:fs/promises";
import net from "node:net";
import { userInfo } from "node:os";
import { join as join2, resolve } from "node:path";
import { createInterface } from "node:readline";

// vendor/chat-core/chat-errors.ts
var labels = /* @__PURE__ */ new Map([
  ["too_large", "\u8BF7\u6C42\u8FC7\u5927"],
  ["rate_limited", "\u8BF7\u6C42\u8FC7\u4E8E\u9891\u7E41"],
  ["timeout", "\u8BF7\u6C42\u8D85\u65F6"],
  ["invalid_params", "\u8BF7\u6C42\u53C2\u6570\u65E0\u6548"],
  ["unavailable", "Worker \u4E0D\u53EF\u7528"],
  ["unknown_method", "Worker \u7248\u672C\u4E0D\u5339\u914D"],
  ["not_permitted", "\u64CD\u4F5C\u672A\u83B7\u5141\u8BB8"],
  ["DataCloneError", "\u8BF7\u6C42\u5E8F\u5217\u5316\u5931\u8D25"],
  ["AbortError", "\u64CD\u4F5C\u5DF2\u53D6\u6D88"],
  ["STORAGE_ERROR", "\u5B58\u50A8\u670D\u52A1\u5F02\u5E38"],
  ["MEDIA_INVALID", "\u5A92\u4F53\u683C\u5F0F\u6216\u5927\u5C0F\u4E0D\u652F\u6301"],
  ["MEDIA_ACCESS_DENIED", "\u65E0\u6743\u4F7F\u7528\u6B64\u9644\u4EF6"],
  ["PAYLOAD_TOO_LARGE", "\u9644\u4EF6\u8FC7\u5927"],
  ["SESSION_REVOKED", "\u8BF7\u91CD\u65B0\u767B\u5F55"],
  ["NOT_CONVERSATION_MEMBER", "\u5DF2\u4E0D\u5728\u6B64\u4F1A\u8BDD\u4E2D"],
  ["VALIDATION_ERROR", "\u670D\u52A1\u5668\u53C2\u6570\u6821\u9A8C\u5931\u8D25"],
  ["RATE_LIMITED", "\u670D\u52A1\u5668\u9650\u6D41"],
  ["fetch failed", "\u7F51\u7EDC\u8FDE\u63A5\u5931\u8D25"],
  ["TypeError", "\u6570\u636E\u7C7B\u578B\u9519\u8BEF"],
  ["RangeError", "\u6570\u636E\u8303\u56F4\u9519\u8BEF"],
  ["action_failed", "\u8BF7\u67E5\u770B\u63D2\u4EF6\u65E5\u5FD7"],
  ["invalid_request", "\u8BF7\u6C42\u683C\u5F0F\u9519\u8BEF"],
  ["cancelled", "\u64CD\u4F5C\u5DF2\u53D6\u6D88"]
]);
var safeMessages = /* @__PURE__ */ new Set([
  ...labels.values(),
  "\u8BF7\u5148\u767B\u5F55",
  "\u767B\u5F55\u72B6\u6001\u5DF2\u66F4\u6539",
  "\u8BF7\u91CD\u65B0\u7C98\u8D34\u56FE\u7247",
  "\u56FE\u7247\u683C\u5F0F\u4E0D\u652F\u6301",
  "\u56FE\u7247\u7C7B\u578B\u4E0D\u5339\u914D",
  "\u89C6\u9891\u7C7B\u578B\u4E0D\u5339\u914D",
  "\u89C6\u9891\u8D85\u8FC7 200 MiB",
  "\u65E0\u6548\u9644\u4EF6\u6D88\u606F",
  "\u672A\u80FD\u8BFB\u53D6\u9644\u4EF6",
  "\u65E0\u6548\u56FE\u7247",
  "\u65E0\u6548\u89C6\u9891",
  "\u8BF7\u91CD\u65B0\u53D1\u9001\u9644\u4EF6",
  "\u56FE\u7247\u8D85\u8FC7 15 MiB",
  "\u672A\u6536\u5230\u9644\u4EF6 ID",
  "\u672A\u8BC6\u522B\u7684\u9519\u8BEF",
  "\u8868\u60C5\u5305\u4E0D\u80FD\u8D85\u8FC7 5 MiB",
  "\u8868\u60C5\u5305\u4EC5\u652F\u6301 PNG\u3001GIF\u3001WebP \u548C JPEG"
]);
function chatFailure(error) {
  const cause = error;
  const message = cause?.message ?? "";
  if (safeMessages.has(message)) return message;
  return labels.get(cause?.code ?? "") ?? labels.get(message) ?? labels.get(cause?.name ?? "") ?? "\u672A\u8BC6\u522B\u7684\u9519\u8BEF";
}

// vendor/chat-core/chat-cache.ts
import { createHash } from "node:crypto";

// vendor/chat-core/chat-media-sources.ts
function keepReadyMedia(old, incoming) {
  if (old.id !== incoming.id || old.updated_at !== incoming.updated_at || incoming.status === "recalled") return incoming;
  function media(previous, next) {
    return next.map((item) => {
      if (item.preview_url || item.compression_status && item.compression_status !== "pending") return item;
      return previous.find((m) => m.id === item.id && m.preview_url) ?? item;
    });
  }
  const merged = { ...incoming };
  if (old.media?.length && incoming.media?.length) merged.media = media(old.media, incoming.media);
  if (old.extend?.cards?.length && incoming.extend?.cards?.length) {
    const cards = incoming.extend.cards.map((card) => {
      const previous = old.extend?.cards?.find((c) => c.id === card.id);
      if (!previous) return card;
      const next = { ...card };
      if (!card.cover_preview_url && previous.cover_preview_url && (card.cover_media_id ? card.cover_media_id === previous.cover_media_id : card.cover_url === previous.cover_url)) {
        next.cover_preview_url = previous.cover_preview_url;
      }
      if (previous.media && card.media) next.media = media(previous.media, card.media);
      return next;
    });
    merged.extend = { ...incoming.extend, cards };
  }
  return merged;
}

// vendor/chat-core/chat-profiles.ts
function renameMember(people, room, id, name, fromMessage = false) {
  const member = room.members.find((m) => m.user_id === id);
  if (!member || fromMessage && member.display_name === name) return false;
  if (room.type === "dm" && id !== people.me?.id) {
    const friend = people.friends.find((f) => f.user_id === id);
    const customTitle = friend ? !!friend.remark?.trim() : !!room.title && room.title !== member.display_name;
    if (!customTitle) room.title = name;
  }
  member.display_name = name;
  return true;
}
function backfillMember(people, room, message) {
  const { sender, sender_id } = message;
  return sender && renameMember(people, room, sender.id ?? sender_id, sender.display_name, true);
}
function updateMessageProfile(message, user) {
  for (const mention of [...message.mentions ?? [], ...message.reply_to?.mentions ?? []]) {
    if (mention.user_id === user.id) mention.display_name = user.display_name;
  }
  if (message.reply_to?.sender_id === user.id) message.reply_to.sender_name = user.display_name;
  if ((message.sender.id ?? message.sender_id) !== user.id) return false;
  message.sender.display_name = user.display_name;
  return true;
}
function updateUser(people, rooms, user) {
  if (people.me?.id === user.id) people.me.display_name = user.display_name;
  const friend = people.friends.find((f) => f.user_id === user.id);
  if (friend) friend.display_name = user.display_name;
  for (const room of rooms) {
    renameMember(people, room, user.id, user.display_name);
    if (room.last_message) updateMessageProfile(room.last_message, user);
  }
}
function updateFriend(people, rooms, friend) {
  const index = people.friends.findIndex((f) => f.user_id === friend.user_id);
  if (index === -1) people.friends.push(friend);
  else people.friends[index] = friend;
  for (const room of rooms) {
    if (room.type === "dm" && room.members.some((m) => m.user_id === friend.user_id)) {
      room.title = friend.remark.trim() || friend.display_name;
    }
  }
}

// vendor/chat-core/chat-cache.ts
var fields = [
  "version",
  "me",
  "rooms",
  "messages",
  "selected",
  "id",
  "username",
  "display_name",
  "type",
  "user_id",
  "title",
  "members",
  "role",
  "online",
  "last_message",
  "last_read_seq",
  "last_seq",
  "unread_count",
  "conversation_id",
  "client_msg_id",
  "seq",
  "sender_id",
  "sender",
  "created_at",
  "updated_at",
  "status",
  "content",
  "summary",
  "mentions",
  "reply_to",
  "sender_name",
  "media",
  "kind",
  "filename",
  "mime_type",
  "size_bytes",
  "width",
  "height",
  "duration_ms",
  "url",
  "preview_url",
  "thumbnail_url",
  "expires_at",
  "compression_status",
  "compressed_mime_type",
  "compressed_size_bytes",
  "compressed_width",
  "compressed_height",
  "extend",
  "cards",
  "platform",
  "source_url",
  "resolved_url",
  "content_type",
  "author",
  "text",
  "cover_media_id",
  "cover_url",
  "cover_preview_url",
  "media_ids",
  "error"
];
function validMentions(items) {
  return items === void 0 || Array.isArray(items) && items.every((m) => typeof m?.user_id === "string" && typeof m.username === "string" && typeof m.display_name === "string");
}
function valid(m) {
  return typeof m.id === "string" && Number.isSafeInteger(m.seq) && typeof m.content === "string" && (m.summary === void 0 || typeof m.summary === "string") && typeof m.sender.display_name === "string" && typeof m.updated_at === "string" && validMentions(m.mentions) && validMentions(m.reply_to?.mentions) && (!m.reply_to || typeof m.reply_to.content === "string") && (!m.extend?.cards || Array.isArray(m.extend.cards) && m.extend.cards.every((card) => typeof card.id === "string" && (!card.media || Array.isArray(card.media) && card.media.every((item) => typeof item.id === "string")))) && Array.isArray(m.media) && m.media.every((item) => typeof item.id === "string");
}
function redact(m, id) {
  if (m.id === id) return { ...m, status: "recalled", content: "", mentions: void 0, summary: void 0, media: [], extend: void 0, reply_to: null };
  return m.reply_to?.id === id ? { ...m, reply_to: { ...m.reply_to, status: "recalled", content: "", mentions: void 0 } } : m;
}
function merge(current, incoming) {
  const bySeq = new Map(current.map((m) => [m.seq, m]));
  for (const m of incoming) {
    const old = bySeq.get(m.seq);
    if (!old) bySeq.set(m.seq, m);
    else if (old.status !== "recalled" && (m.status === "recalled" || Date.parse(old.updated_at) <= Date.parse(m.updated_at))) {
      bySeq.set(m.seq, keepReadyMedia(old, m));
    }
  }
  let rows = [...bySeq.values()].sort((a, b) => a.seq - b.seq);
  for (const m of rows) if (m.status === "recalled") rows = rows.map((row) => redact(row, m.id));
  return rows;
}
var ChatCache = class {
  constructor(storage, base, userId) {
    this.storage = storage;
    this.userId = userId;
    this.key = "chat:cache:" + createHash("sha256").update(JSON.stringify([base, userId])).digest("hex");
  }
  key;
  timer;
  writing = Promise.resolve();
  closed = false;
  messages = /* @__PURE__ */ new Map();
  me;
  friends = [];
  rooms = [];
  selected = "";
  async restore() {
    try {
      const data = await this.storage.get(this.key);
      if (this.closed || data?.version !== 1 || data.me.id !== this.userId || typeof data.me.display_name !== "string" || !Array.isArray(data.rooms) || !data.rooms.every((r) => typeof r.id === "string" && typeof r.title === "string" && Number.isSafeInteger(r.last_seq) && Number.isSafeInteger(r.last_read_seq) && Array.isArray(r.members) && r.members.every((m) => typeof m.display_name === "string" && typeof m.username === "string") && (!r.last_message || valid(r.last_message)))) return;
      const messages = /* @__PURE__ */ new Map();
      for (const [id, rows] of data.messages) {
        if (!data.rooms.some((room) => room.id === id)) continue;
        if (!Array.isArray(rows) || rows.length > 50 || !rows.every((m, i) => valid(m) && m.conversation_id === id && m.seq > (rows[i - 1]?.seq ?? 0))) return;
        messages.set(id, rows);
      }
      this.messages = messages;
      this.me = data.me;
      this.rooms = data.rooms;
      this.selected = this.rooms.some((r) => r.id === data.selected) ? data.selected : "";
    } catch {
    }
  }
  schedule() {
    if (this.me && !this.closed && !this.timer) this.timer = setTimeout(() => this.flush(), 400);
  }
  flush() {
    if (!this.timer || !this.me) return;
    clearTimeout(this.timer);
    this.timer = void 0;
    const snapshot = {
      version: 1,
      me: this.me,
      rooms: this.rooms,
      selected: this.selected,
      messages: [...this.messages]
    };
    this.writing = this.writing.then(() => this.storage.set(this.key, JSON.parse(JSON.stringify(snapshot, fields)))).catch(() => {
    });
  }
  close(remove) {
    if (!remove) this.flush();
    this.closed = true;
    clearTimeout(this.timer);
    this.messages.clear();
    this.friends = [];
    this.rooms = [];
    this.me = void 0;
    if (remove) this.writing = this.writing.then(() => this.storage.delete(this.key)).catch(() => {
    });
    return this.writing;
  }
  update(me, rooms, friends) {
    this.me = me;
    this.rooms = rooms;
    this.friends = friends;
    const ids = new Set(rooms.map((r) => r.id));
    for (const id of this.messages.keys()) if (!ids.has(id)) this.messages.delete(id);
    if (!ids.has(this.selected)) this.selected = "";
    this.schedule();
  }
  put(room) {
    this.rooms = [room, ...this.rooms.filter((r) => r.id !== room.id)];
    this.schedule();
  }
  select(id) {
    if (this.selected !== id) {
      this.selected = id;
      this.schedule();
    }
    return this.messages.get(id) ?? [];
  }
  remember(id, messages) {
    if (!this.rooms.some((r) => r.id === id)) return;
    const next = messages.filter((m) => m.conversation_id === id && Number.isSafeInteger(m.seq));
    if (!next.length) return;
    const rows = merge(this.messages.get(id) ?? [], next).slice(-50);
    this.messages.set(id, rows);
    this.schedule();
  }
  userUpdated(user) {
    updateUser(this, this.rooms, user);
    for (const rows of this.messages.values()) {
      for (const message of rows) updateMessageProfile(message, user);
    }
    this.schedule();
  }
  friendUpdated(friend) {
    updateFriend(this, this.rooms, friend);
    this.schedule();
  }
  receive(m, isNew = false) {
    const room = this.rooms.find((r) => r.id === m.conversation_id);
    if (!room || !Number.isSafeInteger(m.seq)) return;
    if (isNew) backfillMember(this, room, m);
    this.remember(room.id, [m]);
    if (m.seq > room.last_seq) {
      if (m.sender_id !== this.userId && m.seq > room.last_read_seq) room.unread_count++;
      room.last_seq = m.seq;
      room.updated_at = m.created_at;
      this.put(room);
    }
    if (m.seq === room.last_seq && (room.last_message?.id !== m.id || room.last_message.status !== "recalled")) {
      room.last_message = { ...m, content: m.content.slice(0, 180), media: [], extend: void 0, reply_to: null };
    }
    if (m.status === "recalled") this.recall(room.id, m.id);
  }
  recall(id, messageId) {
    const room = this.rooms.find((r) => r.id === id);
    if (room?.last_message) room.last_message = redact(room.last_message, messageId);
    const rows = this.messages.get(id);
    if (rows) this.messages.set(id, rows.map((m) => redact(m, messageId)));
    this.schedule();
  }
  read(id, seq) {
    const room = this.rooms.find((r) => r.id === id);
    if (!room || room.last_read_seq >= seq) return;
    room.last_read_seq = seq;
    if (seq >= room.last_seq) room.unread_count = 0;
    this.schedule();
  }
  async align(client, id, cursor) {
    const room = this.rooms.find((r) => r.id === id);
    const rows = this.messages.get(id) ?? [];
    const hole = rows.findIndex((m, i) => i > 0 && m.seq !== rows[i - 1].seq + 1);
    const tail = cursor ?? rows.at(-1)?.seq ?? 0;
    const after = hole < 0 ? tail : Math.min(tail, rows[hole - 1].seq);
    const gap = (room?.last_seq ?? 0) - after;
    let page;
    if (!after || gap > 100 || gap < 0) {
      page = await client.listMessages(id, { limit: 50 });
    } else {
      const delta = gap ? await client.listMessages(id, { afterSeq: after, limit: 100 }) : void 0;
      if (delta?.has_more) page = await client.listMessages(id, { limit: 50 });
      else {
        page = await client.listMessages(id, { beforeSeq: after + 1, limit: 50 });
        if (delta) page.messages.push(...delta.messages);
      }
    }
    const latest = this.messages.get(id) ?? [];
    const first = page.messages[0]?.seq;
    if (first) page.messages = merge(latest.filter((m) => m.seq >= first), page.messages);
    this.remember(id, page.messages);
    return page;
  }
  async warm(client) {
    for (const room of this.rooms) {
      if (this.closed) return;
      if (!this.rooms.includes(room)) continue;
      if (room.id !== this.selected && room.last_seq) await this.align(client, room.id).catch(() => {
      });
    }
  }
};

// vendor/chat-core/chat-images.ts
import { createHash as createHash2, randomUUID } from "node:crypto";

// vendor/chat-core/chat-protocol.ts
var imageChunk = 60 * 1024;
var imageDownloadChunk = 192 * 1024;
var videoTypes = ["video/mp4", "video/quicktime", "video/webm"];
var videoLimit = 200 * 1024 * 1024;
var uploadLimit = 15 * 1024 * 1024;
var stickerLimit = 5 * 1024 * 1024;
var attachmentLimit = 9;
var stickerTypes = ["image/png", "image/jpeg", "image/webp", "image/gif"];
var imageTypes = [...stickerTypes, "image/heic"];
function checkSticker(mime, size) {
  if (size > stickerLimit) throw new Error("\u8868\u60C5\u5305\u4E0D\u80FD\u8D85\u8FC7 5 MiB");
  if (!size || !stickerTypes.includes(mime)) throw new Error("\u8868\u60C5\u5305\u4EC5\u652F\u6301 PNG\u3001GIF\u3001WebP \u548C JPEG");
}
function imageFilename(value, mime) {
  const name = value.trim();
  if (name && Array.from(name).length <= 255) return name;
  if (videoTypes.includes(mime)) return mime === "video/quicktime" ? "video.mov" : "video." + mime.slice(6);
  return "clipboard." + mime.slice(6);
}
function imageMime(bytes) {
  const header = String.fromCharCode(...bytes.subarray(0, 12));
  if (header.startsWith("\x89PNG\r\n\n")) return "image/png";
  if (header.startsWith("\xFF\xD8\xFF")) return "image/jpeg";
  if (/^GIF8[79]a/.test(header)) return "image/gif";
  if (header.startsWith("RIFF") && header.slice(8) === "WEBP") return "image/webp";
  if (/^ftyp(heic|heix|mif1)/.test(header.slice(4))) return "image/heic";
}
function videoMime(bytes) {
  const header = String.fromCharCode(...bytes.subarray(0, 12));
  if (header.startsWith("E\xDF\xA3")) return "video/webm";
  if (header.length < 12 || header.slice(4, 8) !== "ftyp") return;
  if (header.slice(8) === "qt  ") return "video/quicktime";
  if (/^(isom|iso[2-9]|mp4[12]|avc1|M4V |MSNV|dash|3gp[4-9])$/.test(header.slice(8))) return "video/mp4";
}

// vendor/chat-core/chat-clipboard.ts
import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { basename } from "node:path";
import { promisify } from "node:util";
var pasteboardReader = String.raw`
ObjC.import('AppKit')
ObjC.import('ImageIO')
function clipboardImages(board, limit) {
  const rows = []
  function png(rep) { return rep.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, {}) }
  function base64(data) { return ObjC.unwrap(data.base64EncodedStringWithOptions(0)) }
  function add(source, entry) {
    if (!source) return
    const thumb = $.CGImageSourceCreateThumbnailAtIndex(source, 0, {
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceThumbnailMaxPixelSize: 80
    })
    if (!thumb) return
    entry.preview = base64(png($.NSBitmapImageRep.alloc.initWithCGImage(thumb)))
    if (entry.preview.length <= 65536) rows.push(entry)
  }
  const items = board.pasteboardItems
  let files = false
  for (let i = 0; i < items.count && rows.length < limit; i++) {
    const value = items.objectAtIndex(i).stringForType('public.file-url')
    if (value.isNil()) continue
    files = true
    const url = $.NSURL.URLWithString(value)
    if (!url.isFileURL || !['', 'localhost'].includes(ObjC.unwrap(url.host) || '')) continue
    const path = ObjC.unwrap(url.path)
    if (!/\.(png|jpe?g|webp|gif|heic)$/i.test(path) || rows.some(row => row.path === path)) continue
    const info = $.NSFileManager.defaultManager.attributesOfItemAtPathError(url.path, null)
    if (info.isNil() || ObjC.unwrap(info.fileType) !== 'NSFileTypeRegular' || info.fileSize > ${uploadLimit}) continue
    add($.CGImageSourceCreateWithURL(url, null), { path })
  }
  if (!files) {
    // Some apps offer a still PNG alongside the original animation.
    let data = board.dataForType('com.compuserve.gif')
    if (data.isNil()) data = board.dataForType('org.webmproject.webp')
    if (data.isNil()) data = board.dataForType('public.png')
    if (data.isNil()) data = board.dataForType('public.jpeg')
    if (data.isNil()) {
      const tiff = board.dataForType('public.tiff')
      if (!tiff.isNil()) {
        const bitmap = $.NSBitmapImageRep.imageRepWithData(tiff)
        if (!bitmap.isNil()) data = png(bitmap)
      }
    }
    if (!data.isNil() && data.length && data.length <= ${uploadLimit}) {
      add($.CGImageSourceCreateWithData(data, null), { data: base64(data) })
    }
  }
  return JSON.stringify(rows)
}
`;
function buildWindowsClipboardScript(limit) {
  return [
    "Add-Type -AssemblyName System.Windows.Forms",
    "Add-Type -AssemblyName System.Drawing",
    "$rows = New-Object System.Collections.ArrayList",
    "function Make-ThumbBase64([System.Drawing.Image]$img) {",
    "  $scale = [Math]::Min(1.0, 80.0 / [Math]::Max(1, [Math]::Max($img.Width, $img.Height)))",
    "  $w = [Math]::Max(1, [int][Math]::Round($img.Width * $scale))",
    "  $h = [Math]::Max(1, [int][Math]::Round($img.Height * $scale))",
    "  $bmp = [System.Drawing.Bitmap]::new($w, $h)",
    "  try {",
    "    $g = [System.Drawing.Graphics]::FromImage($bmp)",
    "    try {",
    "      $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic",
    "      $g.DrawImage($img, 0, 0, $w, $h)",
    "    } finally { $g.Dispose() }",
    "    $ms = New-Object System.IO.MemoryStream",
    "    try {",
    "      $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)",
    "      return [Convert]::ToBase64String($ms.ToArray())",
    "    } finally { $ms.Dispose() }",
    "  } finally { $bmp.Dispose() }",
    "}",
    "if ([System.Windows.Forms.Clipboard]::ContainsFileDropList()) {",
    "  $seen = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)",
    "  foreach ($p in [System.Windows.Forms.Clipboard]::GetFileDropList()) {",
    `    if ($rows.Count -ge ${limit}) { break }`,
    '    if (-not ($p -match "\\.(png|jpe?g|webp|gif|heic)$")) { continue }',
    '    if ($p -notmatch "^[a-z]:[\\\\/]") { continue }',
    "    if (-not $seen.Add($p)) { continue }",
    "    try {",
    "      $fi = [System.IO.FileInfo]::new($p)",
    `      if (-not $fi.Exists -or $fi.Length -le 0 -or $fi.Length -gt ${uploadLimit}) { continue }`,
    "      if (($fi.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) { continue }",
    '      $preview = ""',
    "      try {",
    "        $img = [System.Drawing.Image]::FromFile($p)",
    "        try { $preview = Make-ThumbBase64 $img } finally { $img.Dispose() }",
    '      } catch { $preview = "" }',
    "      if ($preview.Length -le 65536) { [void]$rows.Add(@{ path = $p; preview = $preview }) }",
    "    } catch {}",
    "  }",
    "} elseif ([System.Windows.Forms.Clipboard]::ContainsImage()) {",
    "  $img = [System.Windows.Forms.Clipboard]::GetImage()",
    "  if ($null -ne $img) {",
    "    try {",
    "      $ms = New-Object System.IO.MemoryStream",
    "      try {",
    "        $img.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)",
    "        $bytes = $ms.ToArray()",
    `        if ($bytes.Length -gt 0 -and $bytes.Length -le ${uploadLimit}) {`,
    "          $preview = Make-ThumbBase64 $img",
    "          if ($preview.Length -le 65536) {",
    "            [void]$rows.Add(@{ data = [Convert]::ToBase64String($bytes); preview = $preview })",
    "          }",
    "        }",
    "      } finally { $ms.Dispose() }",
    "    } finally { $img.Dispose() }",
    "  }",
    "}",
    "$json = ConvertTo-Json -InputObject @($rows) -Compress -Depth 3",
    "[Console]::Out.Write([Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($json)))"
  ].join("\n");
}
async function readFileImage(path) {
  if (process.platform === "win32") {
    const info = await lstat(path);
    if (info.isSymbolicLink() || !info.isFile() || info.size <= 0 || info.size > uploadLimit) return;
    const file2 = await open(path, constants.O_RDONLY);
    try {
      const stat3 = await file2.stat();
      if (stat3.isFile() && stat3.size > 0 && stat3.size <= uploadLimit) return await file2.readFile();
    } finally {
      await file2.close();
    }
    return;
  }
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (info.isFile() && info.size > 0 && info.size <= uploadLimit) return await file.readFile();
  } finally {
    await file.close();
  }
}
async function readRawClipboardRows(limit, signal) {
  if (process.platform === "darwin") {
    const script = pasteboardReader + `
clipboardImages($.NSPasteboard.generalPasteboard, ${limit})`;
    const { stdout } = await promisify(execFile)("/usr/bin/osascript", ["-l", "JavaScript", "-e", script], {
      signal,
      timeout: 15e3,
      maxBuffer: 22 * 1024 * 1024
    });
    return JSON.parse(stdout);
  }
  if (process.platform === "win32") {
    const encoded = Buffer.from(buildWindowsClipboardScript(limit), "utf16le").toString("base64");
    const { stdout } = await promisify(execFile)("powershell.exe", [
      "-STA",
      "-NoProfile",
      "-NonInteractive",
      "-WindowStyle",
      "Hidden",
      "-EncodedCommand",
      encoded
    ], {
      signal,
      timeout: 15e3,
      windowsHide: true,
      maxBuffer: 28 * 1024 * 1024
    });
    const trimmed = stdout.trim();
    if (!trimmed) return [];
    const parsed = JSON.parse(Buffer.from(trimmed, "base64").toString("utf8"));
    return Array.isArray(parsed) ? parsed : [];
  }
  return [];
}
async function readClipboardImages(limit, signal) {
  if (process.platform !== "darwin" && process.platform !== "win32" || !Number.isInteger(limit) || limit < 1 || limit > attachmentLimit) return [];
  const rows = await readRawClipboardRows(limit, signal);
  const images = [];
  for (const row of rows) {
    signal.throwIfAborted();
    const bytes = row.path ? await readFileImage(row.path).catch(() => void 0) : Buffer.from(row.data ?? "", "base64");
    if (!bytes || bytes.length > uploadLimit) continue;
    const mime = imageMime(bytes);
    if (!mime) continue;
    const filename = row.path ? basename(row.path) : "clipboard." + mime.slice(6);
    images.push({ bytes, filename, preview: row.preview ? "data:image/png;base64," + row.preview : "" });
  }
  return images;
}

// vendor/chat-core/chat-images.ts
var maxImage = 25 * 1024 * 1024;
var cacheBudget = 72 * 1024 * 1024;
function mediaKey(id, variant) {
  if (variant !== "preview" && variant !== "original") throw new Error("\u65E0\u6548\u5A92\u4F53\u7248\u672C");
  return variant + ":" + id;
}
var ChatImages = class {
  constructor(client, signal, readImages = readClipboardImages) {
    this.client = client;
    this.signal = signal;
    this.readImages = readImages;
    signal.addEventListener("abort", () => {
      for (const id of this.videos.keys()) this.releaseVideo(id);
      for (const id of this.uploads.keys()) this.discardUpload(id);
    }, { once: true });
  }
  uploads = /* @__PURE__ */ new Map();
  clipboard = /* @__PURE__ */ new Map();
  cache = /* @__PURE__ */ new Map();
  pending = /* @__PURE__ */ new Map();
  covers = /* @__PURE__ */ new Map();
  size = 0;
  videos = /* @__PURE__ */ new Map();
  async readClipboard(limit) {
    const images = await this.readImages(limit, this.signal);
    this.signal.throwIfAborted();
    const result = [];
    let total = 0;
    for (const image of [...this.clipboard.values(), ...images]) total += image.bytes.length;
    if (total > attachmentLimit * uploadLimit || this.clipboard.size + images.length > 64) {
      throw new Error("\u8BF7\u5148\u53D1\u9001\u6216\u79FB\u9664\u5F85\u53D1\u56FE\u7247");
    }
    for (const image of images) {
      const clipboardId = randomUUID();
      this.clipboard.set(clipboardId, image);
      result.push({ clipboardId, preview: image.preview });
    }
    return result;
  }
  discard(ids) {
    for (const id of ids) this.clipboard.delete(id);
    return null;
  }
  async sendMedia(bytes, filename, mime, kind) {
    this.signal.throwIfAborted();
    if (kind === "sticker") checkSticker(mime, bytes.length);
    const media = await this.client.uploadMedia({
      kind,
      mime_type: mime,
      filename: imageFilename(filename, mime)
    }, bytes);
    this.signal.throwIfAborted();
    return media.id;
  }
  async uploadSticker(input) {
    const id = await this.uploadAttachment(input, "sticker");
    if (!id) return null;
    this.signal.throwIfAborted();
    return (await this.client.saveSticker(id)).sticker;
  }
  async uploadAttachment(input, kind) {
    if (!("clipboardId" in input)) {
      return this.upload(input, kind ?? (videoTypes.includes(input.mimeType) ? "video" : "image"));
    }
    const image = this.clipboard.get(input.clipboardId);
    if (!image) throw new Error("\u8BF7\u91CD\u65B0\u7C98\u8D34\u56FE\u7247");
    const { bytes, filename } = image;
    const mime_type = imageMime(bytes);
    if (!mime_type) throw new Error("\u56FE\u7247\u683C\u5F0F\u4E0D\u652F\u6301");
    return this.sendMedia(bytes, filename, mime_type, kind ?? "image");
  }
  discardUpload(id) {
    clearTimeout(this.uploads.get(id)?.expiry);
    this.uploads.delete(id);
    return null;
  }
  async upload({ uploadId, convId, offset, data, final, mimeType, filename }, kind) {
    const allowed = kind === "sticker" ? stickerTypes : kind === "video" ? videoTypes : imageTypes;
    if (!allowed.includes(mimeType) || !uploadId || uploadId.length > 64 || typeof filename !== "string" || !Number.isSafeInteger(offset) || offset < 0 || typeof final !== "boolean" || !data || data.length > imageChunk || data.length % 4 || !/^[a-zA-Z0-9+/]+={0,2}$/.test(data)) {
      throw new Error(kind === "video" ? "\u65E0\u6548\u89C6\u9891" : "\u65E0\u6548\u56FE\u7247");
    }
    if (!offset && !this.uploads.has(uploadId) && this.uploads.size < 2) {
      this.uploads.set(uploadId, { kind, convId, mimeType, filename, chunks: [], size: 0 });
    }
    const upload = this.uploads.get(uploadId);
    if (!upload || upload.kind !== kind || upload.convId !== convId || upload.mimeType !== mimeType || upload.filename !== filename || offset !== upload.size) throw new Error("\u8BF7\u91CD\u65B0\u53D1\u9001\u9644\u4EF6");
    const bytes = Buffer.from(data, "base64");
    upload.size += bytes.length;
    if (upload.size > (kind === "sticker" ? stickerLimit : kind === "video" ? videoLimit : uploadLimit)) {
      this.discardUpload(uploadId);
      if (kind === "video") throw new Error("\u89C6\u9891\u8D85\u8FC7 200 MiB");
      throw new Error(kind === "sticker" ? "\u8868\u60C5\u5305\u4E0D\u80FD\u8D85\u8FC7 5 MiB" : "\u56FE\u7247\u8D85\u8FC7 15 MiB");
    }
    upload.chunks.push(bytes);
    clearTimeout(upload.expiry);
    if (!final) {
      upload.expiry = setTimeout(() => this.discardUpload(uploadId), 9e4).unref();
      return null;
    }
    this.uploads.delete(uploadId);
    const media = Buffer.concat(upload.chunks, upload.size);
    upload.chunks.length = 0;
    if (kind === "video") {
      if (videoMime(media) !== mimeType) throw new Error("\u89C6\u9891\u7C7B\u578B\u4E0D\u5339\u914D");
    } else if (imageMime(media) !== mimeType) throw new Error("\u56FE\u7247\u7C7B\u578B\u4E0D\u5339\u914D");
    return this.sendMedia(media, filename, mimeType, kind);
  }
  // Some cards have signed links only. Bind them to a local ID when returning
  // the card so the panel can never ask the worker to fetch an arbitrary URL.
  bindCover(card) {
    if (card.cover_media_id || !card.cover_url || card.media?.some((m) => m.url === card.cover_url)) return card;
    const id = "cover:" + createHash2("sha256").update(card.cover_url).digest("hex");
    this.covers.delete(id);
    if (this.covers.size >= 512) this.covers.delete(this.covers.keys().next().value);
    this.covers.set(id, { original: card.cover_url, preview: card.cover_preview_url });
    return { ...card, cover_media_id: id };
  }
  async download(id, variant, key) {
    const cover = this.covers.get(id);
    const coverLink = cover?.[variant];
    if (cover && !coverLink) throw new Error("\u65E0\u6548\u5C01\u9762\u5730\u5740");
    const bytes = Buffer.from(coverLink ? await this.client.downloadCover(coverLink, maxImage) : await this.client.downloadMedia(id, maxImage, variant));
    const mime = imageMime(bytes);
    if (!mime) throw new Error("\u56FE\u7247\u683C\u5F0F\u4E0D\u652F\u6301");
    const url = "data:" + mime + ";base64," + bytes.toString("base64");
    while (this.cache.size >= 64 || this.size + url.length > cacheBudget) {
      const oldest = this.cache.keys().next().value;
      this.size -= this.cache.get(oldest).length;
      this.cache.delete(oldest);
    }
    this.cache.set(key, url);
    this.size += url.length;
    return url;
  }
  releaseVideo(transferId) {
    const transfer = this.videos.get(transferId);
    if (transfer) {
      clearTimeout(transfer.expiry);
      this.videos.delete(transferId);
      transfer.controller.abort();
    }
    return null;
  }
  // Inline and full-screen players may be reading different variants concurrently.
  // Each reader owns its cursor and cancellation, even across shared workspaces.
  async videoPart(id, offset, variant = "original", transferId = "legacy:" + variant) {
    if (!Number.isSafeInteger(offset) || offset < 0) throw new Error("\u65E0\u6548\u89C6\u9891\u504F\u79FB\u91CF");
    if (!transferId || typeof transferId !== "string" || transferId.length > 64) throw new Error("\u65E0\u6548\u89C6\u9891\u8BF7\u6C42");
    this.signal.throwIfAborted();
    const key = mediaKey(id, variant);
    if (!offset) {
      this.releaseVideo(transferId);
      if (this.videos.size >= 3) throw new Error("\u6B63\u5728\u4E0B\u8F7D\u53E6\u4E00\u4E2A\u89C6\u9891");
      const controller = new AbortController();
      this.videos.set(transferId, {
        key,
        controller,
        bytes: this.client.downloadMedia(id, videoLimit, variant, controller.signal),
        expiry: setTimeout(() => this.releaseVideo(transferId), 12e4).unref()
      });
    }
    const current = this.videos.get(transferId);
    if (!current || current.key !== key) throw new Error("\u8BF7\u91CD\u65B0\u6253\u5F00\u89C6\u9891");
    try {
      const bytes = await current.bytes;
      current.controller.signal.throwIfAborted();
      if (offset >= bytes.length) throw new Error("\u89C6\u9891\u8BFB\u53D6\u5931\u8D25");
      const end = Math.min(offset + 512 * 1024, bytes.length);
      const data = Buffer.from(bytes.buffer, bytes.byteOffset + offset, end - offset).toString("base64");
      clearTimeout(current.expiry);
      if (end === bytes.length) this.videos.delete(transferId);
      else current.expiry = setTimeout(() => this.releaseVideo(transferId), 3e4).unref();
      return { data, total: bytes.length };
    } catch (error) {
      if (current === this.videos.get(transferId)) this.releaseVideo(transferId);
      throw error;
    }
  }
  async get(id, offset = 0, variant = "original") {
    const key = mediaKey(id, variant);
    let url = this.cache.get(key);
    if (url) {
      this.cache.delete(key);
      this.cache.set(key, url);
    } else {
      if (!this.pending.has(key)) {
        this.pending.set(key, this.download(id, variant, key).finally(() => this.pending.delete(key)));
      }
      url = await this.pending.get(key);
    }
    if (!Number.isSafeInteger(offset) || offset < 0 || offset >= url.length) throw new Error("\u56FE\u7247\u8BFB\u53D6\u5931\u8D25");
    return { data: url.slice(offset, offset + imageDownloadChunk), total: url.length };
  }
};

// vendor/chat-core/sdk/http.ts
var DEFAULT_SERVER = "https://kr.puresoft.dpdns.org/chat";
var PuresoftError = class extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
    this.name = "PuresoftError";
  }
};
function serverBase(value = DEFAULT_SERVER) {
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new TypeError("Expected an HTTP(S) base URL without credentials, query or fragment");
  return url.origin + url.pathname.replace(/\/+$/, "");
}
function segment(id) {
  if (!id || id === "." || id === "..") throw new TypeError("Invalid resource ID");
  return encodeURIComponent(id);
}
var Http = class {
  constructor(base, options) {
    this.base = base;
    this.#fetch = options.fetch ?? globalThis.fetch;
    this.#signal = options.signal;
  }
  #fetch;
  #signal;
  #requestSignal(signal) {
    if (!signal || signal === this.#signal) return this.#signal;
    return this.#signal ? AbortSignal.any([this.#signal, signal]) : signal;
  }
  async request(path, token, method = "GET", body, signal) {
    const headers = new Headers();
    if (token) headers.set("Authorization", "Bearer " + token);
    if (body !== void 0) headers.set("Content-Type", "application/json; charset=utf-8");
    const request = this.#requestSignal(signal);
    const response = await this.#fetch(this.base + path, {
      method,
      headers,
      body: JSON.stringify(body),
      signal: request,
      redirect: "error"
    });
    if (response.status === 204) return void 0;
    const data = signal ? this.#read(response, 1024 * 1024, request).then((bytes) => JSON.parse(bytes.toString("utf8"))) : response.json();
    if (!response.ok) {
      const { error } = await data.catch(() => ({})) ?? {};
      request?.throwIfAborted();
      throw new PuresoftError(
        response.status,
        error?.code ?? "HTTP_ERROR",
        error?.message ?? `HTTP ${response.status}${response.statusText ? " " + response.statusText : ""}`
      );
    }
    return data;
  }
  // Keep signed transfers completely separate from authenticated API calls.
  async #transfer(url, bytes, signedHeaders, signal = this.#signal) {
    const headers = new Headers(signedHeaders);
    headers.delete("Authorization");
    const response = await this.#fetch(url, {
      method: bytes ? "PUT" : "GET",
      headers,
      body: bytes,
      credentials: "omit",
      redirect: "error",
      signal
    });
    if (!response.ok) {
      void response.body?.cancel().catch(() => {
      });
      throw new PuresoftError(response.status, "STORAGE_ERROR", "Signed media transfer failed");
    }
    return response;
  }
  async uploadMedia(api2, input, bytes, thumbnail) {
    const signed = await api2.presignMedia({
      ...input,
      size_bytes: bytes.byteLength,
      ...thumbnail && { has_thumbnail: true, thumbnail_mime_type: thumbnail.mime_type }
    });
    await this.#transfer(signed.upload_url, bytes, signed.upload_headers);
    if (thumbnail) {
      if (!signed.thumbnail_upload_url) throw new Error("Missing signed thumbnail URL");
      await this.#transfer(signed.thumbnail_upload_url, thumbnail.bytes, signed.thumbnail_upload_headers ?? {});
    }
    return api2.completeMedia(signed.media_id);
  }
  async downloadMedia(api2, id, maxBytes = 200 * 1024 * 1024, signal, variant = "original") {
    const links = await api2.getMediaUrl(id, signal);
    const url = variant === "preview" ? links.preview_url : links.url;
    if (!url) throw new Error("Media variant unavailable");
    return this.downloadSigned(url, maxBytes, signal);
  }
  async downloadSigned(url, maxBytes, signal) {
    const transfer = this.#requestSignal(signal);
    const response = await this.#transfer(url, void 0, void 0, transfer);
    return this.#read(response, maxBytes, transfer);
  }
  async #read(response, maxBytes, transfer) {
    const reader = response.body?.getReader();
    if (!reader) throw new Error("Empty media response");
    const cancel = () => {
      void reader.cancel().catch(() => {
      });
    };
    transfer?.addEventListener("abort", cancel, { once: true });
    const chunks = [];
    let size = 0;
    try {
      if (transfer?.aborted) {
        cancel();
        transfer.throwIfAborted();
      }
      if (Number(response.headers.get("content-length")) > maxBytes) {
        cancel();
        throw new RangeError("Media exceeds download limit");
      }
      for (; ; ) {
        const { value, done } = await reader.read();
        transfer?.throwIfAborted();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) {
          cancel();
          throw new RangeError("Media exceeds download limit");
        }
        chunks.push(value);
      }
      return Buffer.concat(chunks, size);
    } finally {
      transfer?.removeEventListener("abort", cancel);
    }
  }
};

// vendor/chat-core/sdk/user.ts
import { randomUUID as randomUUID2 } from "node:crypto";

// vendor/chat-core/sdk/transport.ts
function openSocket(url) {
  return new WebSocket(url);
}

// vendor/chat-core/sdk/socket.ts
var ChatSocket = class {
  #listeners = /* @__PURE__ */ Object.create(null);
  #socket;
  #retry;
  #heartbeat;
  #attempt = 0;
  #state = "disconnected";
  #options;
  constructor(options) {
    for (const interval of [options.heartbeatMs, options.reconnectMs, options.maxReconnectMs]) {
      if (interval !== void 0 && (!Number.isSafeInteger(interval) || interval < 1 || interval > 2147483647)) {
        throw new RangeError("Invalid WebSocket interval");
      }
    }
    this.#options = {
      socketFactory: options.socketFactory ?? openSocket,
      heartbeatMs: options.heartbeatMs ?? 25e3,
      reconnectMs: options.reconnectMs ?? 1e3,
      maxReconnectMs: options.maxReconnectMs ?? 3e4
    };
  }
  get state() {
    return this.#state;
  }
  on(event, listener) {
    const callbacks = this.#listeners[event] ??= /* @__PURE__ */ new Set();
    callbacks.add(listener);
    return () => callbacks.delete(listener);
  }
  emit(event, payload) {
    const failed = () => {
      if (event !== "error") this.emit("error", { code: "CALLBACK_ERROR", message: String(event) });
    };
    for (const fn of this.#listeners[event] ?? []) {
      try {
        void Promise.resolve(fn(payload)).catch(failed);
      } catch {
        failed();
      }
    }
  }
  #setState(state) {
    if (this.#state === state) return;
    this.#state = state;
    this.emit("state", state);
  }
  connect() {
    if (this.#state !== "disconnected") return;
    this.#setState("connecting");
    this.#open();
  }
  disconnect() {
    clearTimeout(this.#retry);
    this.#attempt = 0;
    this.#close();
    this.#setState("disconnected");
  }
  #close() {
    clearInterval(this.#heartbeat);
    const old = this.#socket;
    this.#socket = void 0;
    old?.close();
  }
  #reconnect() {
    this.#close();
    const { reconnectMs, maxReconnectMs } = this.#options;
    const delay2 = Math.min(maxReconnectMs, reconnectMs * 2 ** this.#attempt++);
    this.#retry = setTimeout(() => this.#open(), delay2);
    this.#setState("reconnecting");
    this.onSocketFailure?.();
  }
  connected() {
    this.#attempt = 0;
    this.#setState("connected");
  }
  send(frame) {
    if (this.#state !== "connected" || this.#socket?.readyState !== 1) return false;
    try {
      this.#socket.send(JSON.stringify(frame));
      return true;
    } catch {
      this.#reconnect();
      return false;
    }
  }
  #open() {
    if (this.#state === "disconnected" || this.#socket) return;
    let socket;
    try {
      socket = this.#socket = this.#options.socketFactory(this.socketUrl());
    } catch {
      this.#reconnect();
      this.emit("error", { code: "WS_CONNECT", message: "Unable to create WebSocket" });
      return;
    }
    let awaitingPong = false;
    let lastTick = Date.now();
    socket.onclose = () => {
      if (this.#socket === socket) this.#reconnect();
    };
    socket.onerror = () => {
      if (this.#socket !== socket) return;
      this.#reconnect();
      this.emit("error", { code: "WS_ERROR", message: "WebSocket connection failed" });
    };
    socket.onmessage = ({ data }) => {
      if (this.#socket !== socket) return;
      try {
        const frame = JSON.parse(data);
        if (frame.event === "pong") awaitingPong = false;
        else this.receive(frame.event, frame.data);
      } catch {
        this.emit("error", { code: "WS_FRAME", message: "Malformed WebSocket event" });
      }
    };
    this.#heartbeat = setInterval(() => {
      if (this.#socket !== socket) return;
      const now = Date.now();
      if (awaitingPong || socket.readyState !== 1 || this.#state !== "connected" || now - lastTick >= 2 * this.#options.heartbeatMs) {
        this.#reconnect();
        return;
      }
      lastTick = now;
      awaitingPong = true;
      try {
        socket.send(JSON.stringify({ op: "ping", ts: now }));
      } catch {
        this.#reconnect();
      }
    }, this.#options.heartbeatMs);
  }
};

// vendor/chat-core/sdk/user.ts
var api = "/api/v1";
var conversation = (id) => "/conversations/" + segment(id);
var unauthorized = () => new PuresoftError(401, "UNAUTHORIZED", "No active session");
var eventFields = {
  connected: "user_id",
  "message.new": "message",
  "message.update": "message",
  "message.recall": "message_id",
  "conversation.updated": "conversation",
  typing: "user_id",
  read_receipt: "user_id",
  presence: "user_id",
  "user.updated": "user",
  "friend.updated": "friend",
  "friend.request": "request",
  "friend.accepted": "friend",
  "friend.rejected": "request",
  "friend.removed": "user_id",
  error: "code"
};
var PuresoftUserClient = class extends ChatSocket {
  #http;
  #onSessionChange;
  #session;
  #refreshing;
  #generation = 0;
  constructor(options = {}) {
    super(options);
    this.#http = new Http(serverBase(options.baseUrl), options);
    this.#onSessionChange = options.onSessionChange;
    if (options.accessToken) {
      this.#session = { accessToken: options.accessToken, refreshToken: options.refreshToken ?? "" };
    }
  }
  async #save(tokens, generation) {
    if (this.#generation !== generation) throw unauthorized();
    if (!tokens.access_token || !tokens.refresh_token) throw new Error("Invalid session response");
    this.#session = { accessToken: tokens.access_token, refreshToken: tokens.refresh_token };
    await this.#onSessionChange?.({ ...this.#session });
  }
  async #clear() {
    ++this.#generation;
    this.#session = void 0;
    this.#refreshing = void 0;
    this.disconnect();
    await this.#onSessionChange?.(null);
  }
  async loginWithKey(accessKey, deviceName = "Puresoft Chat", platform = "cli") {
    const generation = this.#generation;
    const result = await this.#http.request(api + "/auth/login-key", void 0, "POST", {
      access_key: accessKey.trim(),
      device_name: deviceName,
      platform
    });
    if (generation !== this.#generation) throw unauthorized();
    this.disconnect();
    this.#refreshing = void 0;
    await this.#save(result, ++this.#generation);
    return result;
  }
  refresh(refreshToken = this.#session?.refreshToken) {
    if (this.#refreshing) return this.#refreshing;
    if (!refreshToken) return Promise.reject(unauthorized());
    const generation = this.#generation;
    const flight = this.#http.request(api + "/auth/refresh", void 0, "POST", {
      refresh_token: refreshToken
    }).then(async (tokens) => {
      await this.#save(tokens, generation);
      return tokens;
    }, async (error) => {
      if (generation === this.#generation && error instanceof PuresoftError && error.status === 401) {
        await this.#clear();
      }
      throw error;
    }).finally(() => {
      if (this.#refreshing === flight) this.#refreshing = void 0;
    });
    return this.#refreshing = flight;
  }
  async #request(path, method = "GET", body, signal) {
    const session = this.#session;
    const generation = this.#generation;
    if (!session) throw unauthorized();
    const send = (current) => this.#http.request(
      api + path,
      current.accessToken,
      method,
      path === "/auth/logout" ? { refresh_token: current.refreshToken || void 0 } : body,
      signal
    );
    try {
      return await send(session);
    } catch (error) {
      if (!(error instanceof PuresoftError) || error.status !== 401 || error.code === "INVALID_CREDENTIALS" || !session.refreshToken || generation !== this.#generation) throw error;
      if (this.#session === session) await this.refresh();
      if (!this.#session || generation !== this.#generation) throw error;
      return send(this.#session);
    }
  }
  async logout() {
    this.disconnect();
    const generation = this.#generation;
    try {
      if (this.#refreshing) await this.#refreshing;
      if (this.#session && generation === this.#generation) await this.#request("/auth/logout", "POST");
    } finally {
      if (generation === this.#generation) await this.#clear();
    }
  }
  async getMe() {
    return (await this.#request("/me")).user;
  }
  async listBots() {
    return (await this.#request("/bots")).bots;
  }
  async listFriends() {
    return (await this.#request("/friends")).friends;
  }
  listFriendRequests() {
    return this.#request("/friends/requests");
  }
  async searchUsers(q) {
    return (await this.#request("/users/search?" + new URLSearchParams({ q }))).users;
  }
  sendFriendRequest(userId, greeting = "") {
    return this.#request("/friends/requests", "POST", { target_user_id: userId, greeting });
  }
  respondFriendRequest(id, accept) {
    return this.#request("/friends/requests/" + segment(id) + "/respond", "POST", {
      action: accept ? "accept" : "reject"
    });
  }
  removeFriend(userId) {
    return this.#request("/friends/" + segment(userId), "DELETE");
  }
  async listConversations() {
    return (await this.#request("/conversations")).conversations;
  }
  async createDM(peerId) {
    return (await this.#request("/conversations/dm", "POST", {
      target_user_id: peerId
    })).conversation;
  }
  async createGroup(title, memberIds) {
    return (await this.#request("/conversations/group", "POST", {
      title,
      member_ids: memberIds
    })).conversation;
  }
  async addGroupMembers(id, memberIds) {
    return (await this.#request(conversation(id) + "/members", "POST", {
      user_ids: memberIds
    })).members;
  }
  async listMessages(id, { beforeSeq, afterSeq, limit } = {}) {
    if (beforeSeq !== void 0 && afterSeq !== void 0) throw new TypeError("Use beforeSeq or afterSeq");
    const query = new URLSearchParams();
    if (beforeSeq !== void 0) query.set("before_seq", String(beforeSeq));
    if (afterSeq !== void 0) query.set("after_seq", String(afterSeq));
    if (limit !== void 0) query.set("limit", String(limit));
    return this.#request(conversation(id) + "/messages" + (query.size ? "?" + query : ""));
  }
  async sendMessage(id, message) {
    const payload = typeof message === "string" ? { content: message } : message;
    return (await this.#request(conversation(id) + "/messages", "POST", {
      ...payload,
      summary: payload.summary?.trim() ? payload.summary : void 0,
      type: payload.type ?? "text",
      client_msg_id: payload.client_msg_id ?? randomUUID2()
    })).message;
  }
  async recallMessage(id, messageId) {
    const path = conversation(id) + "/messages/" + segment(messageId) + "/recall";
    return (await this.#request(path, "POST", {})).message;
  }
  markRead(id, seq) {
    return this.#request(conversation(id) + "/read", "POST", { last_read_seq: seq });
  }
  async listStickers() {
    return (await this.#request("/stickers")).stickers;
  }
  saveSticker(mediaId, label) {
    return this.#request("/stickers", "POST", { media_id: mediaId, label });
  }
  deleteSticker(stickerId) {
    return this.#request("/stickers/" + segment(stickerId), "DELETE");
  }
  presignMedia(input) {
    return this.#request("/media/presign", "POST", input);
  }
  async completeMedia(id) {
    return (await this.#request("/media/" + segment(id) + "/complete", "POST", {})).media;
  }
  getMediaUrl(id, signal) {
    return this.#request("/media/" + segment(id) + "/url", "GET", void 0, signal);
  }
  uploadMedia(input, bytes, thumbnail) {
    return this.#http.uploadMedia(this, input, bytes, thumbnail);
  }
  downloadMedia(id, maxBytes, variant = "original", signal) {
    return this.#http.downloadMedia(this, id, maxBytes, signal, variant);
  }
  downloadCover(url, maxBytes) {
    const link = new URL(url);
    if (link.protocol !== "https:" || link.username || link.password) throw new Error("\u65E0\u6548\u5C01\u9762\u5730\u5740");
    return this.#http.downloadSigned(url, maxBytes);
  }
  connect() {
    if (!this.#session) throw unauthorized();
    super.connect();
  }
  socketUrl() {
    if (!this.#session) throw unauthorized();
    const url = new URL(this.#http.base + "/v1/ws");
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    url.searchParams.set("token", this.#session.accessToken);
    return url.href;
  }
  onSocketFailure() {
    if (this.#session?.refreshToken) void this.getMe().catch(() => {
    });
  }
  receive(name, payload) {
    if (!Object.hasOwn(eventFields, name)) return;
    const event = name;
    const data = payload;
    if (!data?.[eventFields[event]]) throw new Error();
    if (event === "connected") this.connected();
    this.emit(event, payload);
  }
  sendTyping(id, isTyping = true) {
    return this.send({ op: "typing", conversation_id: id, is_typing: isTyping });
  }
};

// vendor/chat-core/chat-worker.ts
var sessionKey = "userSession";
function panelData(data, images) {
  return JSON.parse(JSON.stringify(data, (key, value) => {
    if (key === "cards" && images && Array.isArray(value)) return value.map((card) => images.bindCover(card));
    if (key === "avatar_url") return null;
    if ([
      "email",
      "key_hint",
      "has_access_key",
      "access_token",
      "refresh_token",
      "accessToken",
      "refreshToken",
      "personalKey",
      "personal_key",
      "password",
      "access_key"
    ].includes(key)) return void 0;
    return value;
  }));
}
function summary(conv) {
  const last = conv.last_message;
  return {
    ...conv,
    last_message: last && { ...last, content: last.content.slice(0, 180), media: [], extend: void 0, reply_to: null }
  };
}
function fitPage(page, forward, images) {
  const messages = panelData(page.messages, images);
  let size = 0;
  for (let i = 0; i < messages.length; i++) {
    size += Buffer.byteLength(JSON.stringify(messages[forward ? i : messages.length - 1 - i])) + 1;
    if (size > 900 * 1024 && i > 0) {
      return { messages: forward ? messages.slice(0, i) : messages.slice(-i), has_more: true };
    }
  }
  return { messages, has_more: page.has_more };
}
async function contacts(client) {
  const [friends, requests, owned] = await Promise.all([
    client.listFriends(),
    client.listFriendRequests(),
    client.listBots()
  ]);
  const bots = owned.filter((bot) => bot.enabled).map(({ user_id, username, display_name, online }) => ({ user_id, username, display_name, online, type: "bot" }));
  return panelData({ friends, bots, ...requests });
}
function startChatWorker(orca, create = (options) => new PuresoftUserClient(options), deviceName = "Orca \xB7 Puresoft Chat") {
  let active;
  let serverUrl = "";
  let stopped = false;
  let ready = Promise.resolve();
  let writing = Promise.resolve();
  let streamTimer;
  const streams = /* @__PURE__ */ new Map();
  function post(event) {
    if (stopped) return;
    orca.panels.post("chat", panelData(event, active?.images));
  }
  function flushStreams() {
    streamTimer = void 0;
    if (!streams.size) return;
    const [id, frame] = streams.entries().next().value;
    streams.delete(id);
    post(frame);
    streamTimer = setTimeout(flushStreams, 80);
  }
  function stop(remove = false) {
    clearTimeout(streamTimer);
    streamTimer = void 0;
    streams.clear();
    const previous = active;
    active = void 0;
    previous?.controller.abort();
    previous?.client.disconnect();
    return previous?.cache?.close(remove);
  }
  function saveSession(session) {
    const write = writing.then(() => session ? orca.secrets.set(sessionKey, JSON.stringify(session)) : orca.secrets.delete(sessionKey));
    writing = write.catch(() => {
    });
    return write;
  }
  function change(fn) {
    const task = ready.then(fn);
    ready = task.then(() => {
    }, () => {
    });
    return task;
  }
  function isActive(client) {
    return active?.client === client;
  }
  function start(saved) {
    stop();
    const controller = new AbortController();
    const baseUrl = serverUrl;
    const client = create({
      baseUrl,
      accessToken: saved?.accessToken,
      refreshToken: saved?.refreshToken,
      // Bound silent loss to two ticks even while the panel is hidden.
      heartbeatMs: 1e4,
      signal: controller.signal,
      onSessionChange(session) {
        if (controller.signal.aborted || !active) return;
        if (!session) {
          const cleared = stop(true);
          post({ event: "signedOut", data: null });
          return Promise.all([cleared, saveSession()]).then(() => {
          });
        }
        active.session = { serverUrl: baseUrl, ...session, userId: active.cache?.userId };
        return saveSession(active.session);
      }
    });
    active = {
      client,
      images: new ChatImages(client, controller.signal),
      controller,
      session: saved,
      cache: saved?.userId ? new ChatCache(orca.storage, baseUrl, saved.userId) : void 0
    };
    for (const event of [
      "state",
      "connected",
      "message.new",
      "message.update",
      "message.recall",
      "typing",
      "presence",
      "read_receipt",
      "conversation.updated",
      "friend.request",
      "friend.accepted",
      "friend.rejected",
      "friend.removed",
      "user.updated",
      "friend.updated"
    ]) {
      client.on(event, (data) => {
        if (active?.client !== client) return;
        const change2 = { event, data };
        const cache = active.cache;
        if (change2.event === "conversation.updated") {
          change2.data.conversation = summary(change2.data.conversation);
          cache?.put(change2.data.conversation);
        }
        if (change2.event === "message.recall") {
          streams.delete(change2.data.message_id);
          cache?.recall(change2.data.conversation_id, change2.data.message_id);
        }
        if (change2.event === "read_receipt" && cache && change2.data.user_id === cache.userId) {
          cache.read(change2.data.conversation_id, change2.data.last_read_seq);
        }
        if (change2.event === "user.updated") cache?.userUpdated(change2.data.user);
        if (change2.event === "friend.updated") cache?.friendUpdated(change2.data.friend);
        if (change2.event === "message.update" || change2.event === "message.new") {
          cache?.receive(change2.data.message, change2.event === "message.new");
        }
        if (change2.event === "message.update") {
          const message = change2.data.message;
          if (message.status === "streaming") {
            if (streamTimer) {
              streams.set(message.id, change2);
              return;
            }
            streamTimer = setTimeout(flushStreams, 80);
          } else streams.delete(message.id);
        }
        post(change2);
      });
    }
    return client;
  }
  async function restore() {
    const url = await orca.settings.get("serverUrl");
    const next = serverBase(typeof url === "string" ? url.trim() : void 0);
    const { protocol, hostname } = new URL(next);
    if (protocol !== "https:" && !["127.0.0.1", "localhost", "[::1]"].includes(hostname)) {
      throw new Error("\u975E\u672C\u673A\u670D\u52A1\u5668\u8BF7\u4F7F\u7528 HTTPS");
    }
    if (stopped || active && next === serverUrl) return;
    stop();
    serverUrl = next;
    await writing;
    const raw = await orca.secrets.get(sessionKey);
    if (!raw || stopped) return;
    let saved;
    try {
      saved = JSON.parse(raw);
    } catch {
      return;
    }
    if (saved?.serverUrl !== serverUrl || typeof saved.accessToken !== "string" || typeof saved.refreshToken !== "string" || !saved.accessToken || !saved.refreshToken) {
      if (saved?.userId) await new ChatCache(orca.storage, saved.serverUrl, saved.userId).close(true);
      return;
    }
    const client = start(saved);
    await active?.cache?.restore();
    if (isActive(client)) client.connect();
  }
  async function bootstrap() {
    const client = active?.client;
    if (!client) return { status: "signedOut" };
    try {
      const [me, conversations, people] = await Promise.all([
        client.getMe(),
        client.listConversations(),
        contacts(client)
      ]);
      if (active?.client !== client) return { status: "signedOut" };
      if (active.cache?.userId !== me.id) {
        void active.cache?.close(true);
        active.cache = new ChatCache(orca.storage, serverUrl, me.id);
        if (active.session) {
          active.session = { ...active.session, userId: me.id };
          await saveSession(active.session).catch(() => {
          });
          if (active?.client !== client) return { status: "signedOut" };
        }
      }
      const rooms = conversations.map(summary);
      active.cache.update(me, rooms, people.friends);
      void active.cache.warm(client);
      return {
        status: "signedIn",
        me: panelData(me),
        conversations: panelData(rooms),
        ...people,
        ws: client.state,
        pendingCount: people.incoming.filter((r) => r.status === "pending").length
      };
    } catch (error) {
      if (!active) return { status: "signedOut" };
      throw error;
    }
  }
  void change(restore).catch(() => {
  });
  orca.settings.onDidChange(({ key }) => {
    if (key !== "serverUrl") return;
    const cleared = stop(true);
    serverUrl = "";
    post({ event: "signedOut", data: null });
    void change(async () => {
      await cleared;
      await restore();
    }).then(() => post({ event: "reload", data: null }), () => {
    });
  });
  orca.panels.handle("chat.getCachedBootstrap", async () => {
    await ready;
    const cache = active?.cache;
    if (!cache?.me || !active) return null;
    const data = panelData({
      status: "signedIn",
      me: cache.me,
      conversations: cache.rooms,
      selected: cache.selected,
      friends: [],
      bots: [],
      incoming: [],
      outgoing: [],
      pendingCount: 0,
      ws: active.client.state
    });
    if (cache.selected) {
      data.page = fitPage({ messages: cache.select(cache.selected), has_more: true }, false, active.images);
      if (Buffer.byteLength(JSON.stringify(data)) > 900 * 1024) delete data.page;
    }
    return data;
  });
  orca.panels.handle("chat.getBootstrap", async () => {
    await ready;
    if (!active) await change(restore);
    return bootstrap();
  });
  orca.panels.handle("chat.loginKey", ({ accessKey }) => change(async () => {
    if (!/^psc_.+/i.test(accessKey.trim()) || accessKey.length > 512) throw new Error("\u8BF7\u8F93\u5165 Personal Key");
    if (!serverUrl) await restore();
    if (active) throw new Error("\u8BF7\u5148\u9000\u51FA\u5F53\u524D\u8D26\u53F7");
    const client = start();
    try {
      await client.loginWithKey(accessKey, deviceName, process.platform === "darwin" ? "macos" : "cli");
      if (stopped || !isActive(client)) throw new Error();
      client.connect();
    } catch (error) {
      stop();
      throw new Error(error instanceof PuresoftError && error.status === 401 ? "Personal Key \u65E0\u6548" : "\u767B\u5F55\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5\u670D\u52A1\u5668\u548C\u7CFB\u7EDF\u94A5\u5319\u4E32");
    }
    return bootstrap();
  }));
  orca.panels.handle("chat.logout", () => change(async () => {
    if (active) await active.client.logout();
    return null;
  }));
  function handle(name, fn) {
    orca.panels.handle(name, async (input) => {
      try {
        await ready;
        const current = active;
        if (!current) throw new Error("\u8BF7\u5148\u767B\u5F55");
        const value = await fn(current.client, input, current.images);
        if (active !== current) throw new Error("\u767B\u5F55\u72B6\u6001\u5DF2\u66F4\u6539");
        return value;
      } catch (error) {
        const upload = name === "chat.uploadAttachment" || name === "chat.uploadSticker";
        if (!upload && name !== "chat.sendMessage" && name !== "chat.saveSticker") throw error;
        const source = upload ? input && typeof input === "object" && "clipboardId" in input ? " \xB7 \u526A\u8D34\u677F" : " \xB7 \u5206\u7247" : "";
        const http = error instanceof PuresoftError && Number.isInteger(error.status) && error.status >= 400 && error.status < 600 ? " \xB7 HTTP " + error.status : "";
        const reason = chatFailure(error);
        orca.log(name + source + http + " \xB7 " + reason);
        throw new Error(reason);
      }
    });
  }
  handle("chat.listContacts", async (c) => {
    const people = await contacts(c);
    if (active?.client === c && active.cache) active.cache.friends = people.friends;
    return people;
  });
  handle("chat.searchUsers", async (c, { q }) => panelData(await c.searchUsers(q)));
  handle("chat.sendFriendRequest", async (c, { userId, greeting }) => panelData(await c.sendFriendRequest(userId, greeting)));
  handle("chat.respondFriendRequest", async (c, { id, accept }) => panelData(await c.respondFriendRequest(id, accept)));
  handle("chat.removeFriend", async (c, { userId }) => {
    await c.removeFriend(userId);
    return null;
  });
  async function created(c, result) {
    const room = await result;
    if (active?.client === c) active.cache?.put(summary(room));
    return panelData(room);
  }
  handle("chat.openDM", (c, { peerId }) => created(c, c.createDM(peerId)));
  handle("chat.createGroup", (c, { title, memberIds }) => created(c, c.createGroup(title, memberIds)));
  handle("chat.addGroupMembers", async (c, { convId, memberIds }) => panelData(await c.addGroupMembers(convId, memberIds)));
  handle("chat.cachedMessages", (_, { convId }, images) => fitPage({ messages: active?.cache?.select(convId) ?? [], has_more: true }, false, images));
  handle("chat.syncRoom", async (c, { convId, cursor }, images) => {
    const cache = active?.cache;
    const page = cache ? await cache.align(c, convId, cursor) : await c.listMessages(convId, { limit: 50 });
    return fitPage(page, false, images);
  });
  handle("chat.listMessages", async (c, { convId, ...query }, images) => {
    const page = await c.listMessages(convId, query);
    if (active?.client === c && !query.beforeSeq) active.cache?.remember(convId, page.messages);
    return fitPage(page, query.afterSeq !== void 0, images);
  });
  handle("chat.sendMessage", async (c, { convId, payload }, images) => {
    const message = await c.sendMessage(convId, payload);
    if (active?.client === c) active.cache?.receive(message);
    return panelData(message, images);
  });
  handle("chat.recallMessage", async (c, { convId, msgId }) => {
    const message = await c.recallMessage(convId, msgId);
    if (active?.client === c) active.cache?.recall(convId, msgId);
    return panelData(message);
  });
  handle("chat.markRead", async (c, { convId, seq }) => {
    const read = await c.markRead(convId, seq);
    if (active?.client === c) active.cache?.read(convId, read.last_read_seq);
    return read;
  });
  handle("chat.sendTyping", (c, { convId, isTyping }) => c.sendTyping(convId, isTyping));
  handle("chat.readClipboardImages", (_, { limit }, images) => images.readClipboard(limit));
  handle("chat.discardClipboardImages", (_, { ids }, images) => images.discard(ids));
  handle("chat.discardUpload", (_, { uploadId }, images) => images.discardUpload(uploadId));
  handle("chat.uploadAttachment", (_, input, images) => images.uploadAttachment(input));
  handle("chat.listStickers", async (c) => panelData(await c.listStickers()));
  handle("chat.saveSticker", async (c, { mediaId, label }) => panelData(await c.saveSticker(mediaId, label)));
  handle("chat.deleteSticker", async (c, { stickerId }) => {
    await c.deleteSticker(stickerId);
    return null;
  });
  handle("chat.uploadSticker", async (_, input, images) => panelData(await images.uploadSticker(input)));
  handle("chat.uploadImage", async (client, input, images) => {
    const id = await images.uploadAttachment(input, "image");
    return id ? panelData(await client.sendMessage(input.convId, {
      client_msg_id: input.uploadId,
      type: "image",
      media_ids: [id]
    })) : null;
  });
  handle("chat.getImageData", (_, { mediaId, offset, variant }, images) => images.get(mediaId, offset, variant));
  handle("chat.getVideoData", (_, { mediaId, offset, variant, transferId }, images) => images.videoPart(mediaId, offset, variant, transferId));
  handle("chat.releaseVideo", (_, { transferId }, images) => images.releaseVideo(transferId));
  handle("chat.getVideoUrl", async (c, { mediaId }) => {
    const { url } = await c.getMediaUrl(mediaId);
    const link = new URL(url);
    if (link.protocol !== "https:" || link.username || link.password) throw new Error("\u65E0\u6548\u89C6\u9891\u5730\u5740");
    return url;
  });
  handle("chat.getWorkspaceContext", async () => {
    const ctx = await orca.host.call("workspace.readContext");
    return ctx ? [ctx.displayName, ctx.branch].filter(Boolean).join(" / ") : "";
  });
  return () => {
    stopped = true;
    return stop();
  };
}

// src/event-queue.ts
import { randomUUID as randomUUID3 } from "node:crypto";
var ChatEventQueue = class {
  maxSize;
  coalesceMs;
  onNotify;
  buffer = [];
  subscribers = /* @__PURE__ */ new Set();
  epoch;
  seq = 0;
  notifyTimer;
  constructor(options = {}) {
    this.maxSize = options.maxSize ?? 500;
    this.coalesceMs = options.coalesceMs ?? 16;
    this.epoch = options.epoch ?? randomUUID3();
    this.onNotify = options.onNotify;
  }
  get cursor() {
    return this.seq;
  }
  get subscribedCount() {
    return this.subscribers.size;
  }
  subscribe(uri) {
    this.subscribers.add(uri);
  }
  unsubscribe(uri) {
    this.subscribers.delete(uri);
  }
  isSubscribed(uri) {
    return this.subscribers.has(uri);
  }
  push(event) {
    const seq = ++this.seq;
    this.buffer.push({ seq, event });
    if (this.buffer.length > this.maxSize) {
      this.buffer.splice(0, this.buffer.length - this.maxSize);
    }
    this.scheduleNotify();
    return seq;
  }
  poll(afterSeq = 0, expectedEpoch) {
    const oldest = this.buffer[0]?.seq;
    const epochMismatch = expectedEpoch !== void 0 && expectedEpoch !== "" && expectedEpoch !== this.epoch;
    const cursorAhead = afterSeq > 0 && afterSeq > this.seq;
    const overflow = afterSeq > 0 && oldest !== void 0 && afterSeq < oldest - 1;
    const reset = epochMismatch || cursorAhead || overflow;
    if (reset) {
      return { cursor: this.seq, epoch: this.epoch, events: [], reset: true };
    }
    const events = this.buffer.filter((entry) => entry.seq > afterSeq).map((entry) => entry.event);
    return { cursor: this.seq, epoch: this.epoch, events, reset: false };
  }
  dispose() {
    if (this.notifyTimer) {
      clearTimeout(this.notifyTimer);
      this.notifyTimer = void 0;
    }
    this.subscribers.clear();
  }
  scheduleNotify() {
    if (!this.subscribers.size || !this.onNotify || this.notifyTimer) return;
    if (this.coalesceMs <= 0) {
      this.onNotify();
      return;
    }
    this.notifyTimer = setTimeout(() => {
      this.notifyTimer = void 0;
      if (this.subscribers.size) this.onNotify?.();
    }, this.coalesceMs);
    this.notifyTimer.unref?.();
  }
};

// src/notifications.ts
import { execFile as execFile2 } from "node:child_process";

// vendor/chat-core/chat-markdown-syntax.ts
var ESCAPABLE = new Set("\\`*_{}[]()#+-.!|~");
var FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})([^\n]*)$/;
function isFenceOpen(line) {
  const match = FENCE_OPEN.exec(line);
  if (!match) return null;
  const marker = match[1];
  const info = match[2].trim();
  if (marker[0] === "`" && info.includes("`")) return null;
  return { char: marker[0], len: marker.length, info };
}
function isFenceClose(line, char, len) {
  const match = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
  return !!match && match[1][0] === char && match[1].length >= len;
}
function findCodeSpanEnd(text, start, ticks, limit = text.length) {
  let i = start;
  while (i < limit) {
    if (text[i] === "`") {
      let run = 0;
      while (i + run < limit && text[i + run] === "`") run++;
      if (run === ticks) return i;
      i += run;
      continue;
    }
    i++;
  }
  return -1;
}
function parseLinkAt(text, start) {
  const limit = Math.min(text.length, start + 258);
  let i = start + 1;
  let bracketDepth = 1;
  while (i < limit && bracketDepth > 0) {
    const ch = text[i];
    if (ch === "\n") return null;
    if (ch === "\\" && i + 1 < limit) {
      i += 2;
      continue;
    }
    if (ch === "`") {
      let run = 0;
      while (i + run < limit && text[i + run] === "`") run++;
      const close = findCodeSpanEnd(text, i + run, run, limit);
      if (close !== -1) {
        i = close + run;
        continue;
      }
      i += run;
      continue;
    }
    if (ch === "[") bracketDepth++;
    else if (ch === "]") bracketDepth--;
    if (bracketDepth > 0) i++;
  }
  if (bracketDepth !== 0 || text[i] !== "]" || text[i + 1] !== "(") return null;
  const label = text.slice(start + 1, i);
  if (!label || label.length > 256 || label.includes("\n")) return null;
  let j = i + 2;
  let parenDepth = 1;
  while (j < text.length && parenDepth > 0) {
    const ch = text[j];
    if (/\s/.test(ch)) return null;
    if (ch === "(") parenDepth++;
    else if (ch === ")") parenDepth--;
    if (parenDepth > 0) j++;
  }
  if (parenDepth !== 0 || text[j] !== ")") return null;
  const rawUrl = text.slice(i + 2, j);
  if (!rawUrl) return null;
  return { label, url: rawUrl, end: j + 1 };
}

// vendor/chat-core/chat-mentions.ts
var identifier = /[a-zA-Z0-9_]/;
function needsMentionSpace(text, start) {
  return start > 0 && /[a-zA-Z0-9_@]/.test(text[start - 1]);
}
function scanMentions(text) {
  const tokens = /* @__PURE__ */ new Map();
  for (const start of mentionStarts(text)) {
    let end = start + 1;
    while (end < text.length && identifier.test(text[end])) end++;
    if (end - start >= 4 && end - start <= 33) tokens.set(start, text.slice(start + 1, end).toLowerCase());
  }
  return tokens;
}
function* mentionStarts(text) {
  if (!text.includes("@")) return;
  let start = 0;
  let offset = 0;
  let fence = null;
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\r$/, "");
    if (fence) {
      if (isFenceClose(line, fence.char, fence.len)) fence = null;
    } else {
      fence = isFenceOpen(line);
      if (!fence && /[^ \t]/.test(line)) {
        offset += raw.length + 1;
        continue;
      }
      yield* scanParagraph(text.slice(start, offset), start);
    }
    offset += raw.length + 1;
    start = offset;
  }
  if (start < text.length) yield* scanParagraph(text.slice(start), start);
}
function* scanParagraph(text, offset) {
  if (!text.includes("@")) return;
  const unclosed = /* @__PURE__ */ new Set();
  for (let i = 0; i < text.length; ) {
    const ch = text[i];
    if (ch === "\\" && ESCAPABLE.has(text[i + 1])) {
      i += 2;
      continue;
    }
    if (ch === "`") {
      let ticks = 1;
      while (text[i + ticks] === "`") ticks++;
      const end = unclosed.has(ticks) ? -1 : findCodeSpanEnd(text, i + ticks, ticks);
      if (end < 0) unclosed.add(ticks);
      i = (end < 0 ? i : end) + ticks;
      continue;
    }
    if (ch === "[") {
      const link = parseLinkAt(text, i);
      if (link && /^https?:\/\//.test(link.url) && new TextEncoder().encode(link.label).length <= 256) {
        i = link.end;
        continue;
      }
    }
    if (ch === "h" && (!i || /[ \t\r\n(<]/.test(text[i - 1])) && (text.startsWith("https://", i) || text.startsWith("http://", i))) {
      while (i < text.length && !/[ \t\r\n<>"')]/.test(text[i])) i++;
      continue;
    }
    if (ch === "@" && !needsMentionSpace(text, i)) yield offset + i;
    i++;
  }
}
function resolveMentionName(person, { members, me, friends }) {
  const id = person.user_id;
  const preferred = me?.id === id ? me.display_name : friends?.find((f) => f.user_id === id)?.remark;
  return preferred?.trim() || members?.find((m) => m.user_id === id)?.display_name?.trim() || person.display_name?.trim() || person.username;
}
function mentionResolver(context, snapshots) {
  return (username) => {
    const lower = username.toLowerCase();
    const person = snapshots?.find((m) => m.username.toLowerCase() === lower) ?? context.members?.find((m) => m.username.toLowerCase() === lower);
    if (!person) return;
    return { username: person.username, label: resolveMentionName(person, context), self: context.me?.id === person.user_id };
  };
}
function formatMentionsPlainText(text, resolve3) {
  let result = "";
  let pos = 0;
  for (const [start, username] of scanMentions(text)) {
    const match = resolve3(username);
    if (!match) continue;
    result += text.slice(pos, start) + "@" + match.label;
    pos = start + 1 + username.length;
  }
  return result + text.slice(pos);
}

// src/notifications.ts
var COWORK_AUMID = "dev.codelycowork.desktop";
var FALLBACK_PS_AUMID = "{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe";
var PS_TOAST_SCRIPT = Buffer.from([
  "$ms = New-Object System.IO.MemoryStream",
  "[Console]::OpenStandardInput().CopyTo($ms)",
  "$payload = [System.Text.Encoding]::UTF8.GetString($ms.ToArray()) | ConvertFrom-Json",
  "[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null",
  "[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null",
  "$title = [System.Security.SecurityElement]::Escape([string]$payload.title)",
  "$body = [System.Security.SecurityElement]::Escape([string]$payload.body)",
  '$xmlStr = "<toast><visual><binding template=""ToastGeneric""><text>$title</text><text>$body</text></binding></visual></toast>"',
  "$xml = New-Object Windows.Data.Xml.Dom.XmlDocument",
  "$xml.LoadXml($xmlStr)",
  "$toast = [Windows.UI.Notifications.ToastNotification]::new($xml)",
  "if ($payload.tag) { $toast.Tag = [string]$payload.tag }",
  "if ($payload.group) { $toast.Group = [string]$payload.group }",
  `$appIds = @('${COWORK_AUMID}', '${FALLBACK_PS_AUMID}')`,
  "foreach ($id in $appIds) {",
  "  try {",
  "    $notifier = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($id)",
  "    $notifier.Show($toast)",
  "    break",
  "  } catch {}",
  "}"
].join("\n"), "utf16le").toString("base64");
function deliverWindowsToast(payload) {
  if (process.platform !== "win32") return Promise.resolve();
  return new Promise((resolve3, reject) => {
    const child = execFile2("powershell.exe", [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-WindowStyle",
      "Hidden",
      "-EncodedCommand",
      PS_TOAST_SCRIPT
    ], {
      windowsHide: true,
      timeout: 15e3
    }, (error, _stdout, stderr) => {
      if (error) {
        reject(new Error(`Toast delivery failed: ${stderr?.trim() || error.message}`));
        return;
      }
      resolve3();
    });
    child.stdin?.on("error", () => {
    });
    child.stdin?.end(Buffer.from(JSON.stringify(payload), "utf8"));
  });
}
function isMentioningUser(content, me) {
  if ([...scanMentions(content).values()].includes(me.username.toLowerCase())) return true;
  const name = me.display_name.trim().toLowerCase();
  if (!name) return false;
  for (const start of mentionStarts(content)) {
    const end = start + 1 + name.length;
    if (content.slice(start + 1, end).toLowerCase() === name && (end === content.length || /[\s\p{P}]/u.test(content[end]))) return true;
  }
  return false;
}
function formatNotificationPreview(message, context = {}) {
  if (message.type === "sticker") return "[\u8868\u60C5]";
  const prefix = message.type === "image" ? "[\u56FE\u7247] " : message.type === "video" ? "[\u89C6\u9891] " : "";
  const text = formatMentionsPlainText(message.content, mentionResolver(context, message.mentions));
  const raw = (prefix + text).replace(/\s+/g, " ").trim();
  if (!raw) return "\u53D1\u6765\u4E00\u6761\u65B0\u6D88\u606F";
  return raw.length > 120 ? raw.slice(0, 119) + "\u2026" : raw;
}
var BackgroundToastNotifier = class {
  hasVisibleClient;
  isEnabled;
  deliver;
  now;
  cooldownMs;
  globalMinIntervalMs;
  log;
  me;
  friends = [];
  conversations = /* @__PURE__ */ new Map();
  seenMessageIds = /* @__PURE__ */ new Set();
  seenOrder = [];
  lastNotifiedByConv = /* @__PURE__ */ new Map();
  lastGlobalNotifiedAt = 0;
  constructor(options) {
    this.hasVisibleClient = options.hasVisibleClient;
    this.isEnabled = options.isEnabled;
    this.deliver = options.deliver ?? deliverWindowsToast;
    this.now = options.now ?? (() => Date.now());
    this.cooldownMs = options.cooldownMs ?? 5e3;
    this.globalMinIntervalMs = options.globalMinIntervalMs ?? 1e3;
    this.log = options.log ?? (() => {
    });
  }
  updateBootstrap(me, conversations, friends) {
    if (me.id !== this.me?.id) this.clearSession();
    this.me = { id: me.id, username: me.username, display_name: me.display_name };
    if (friends) this.updateFriends(friends);
    this.conversations.clear();
    for (const conv of conversations) this.updateConversation(conv);
  }
  updateFriends(friends) {
    this.friends = friends.map((friend) => ({ ...friend }));
  }
  updateConversation(conv) {
    this.conversations.set(conv.id, { ...conv, members: conv.members.map((m) => ({ ...m })), last_message: null });
  }
  clearSession() {
    this.me = void 0;
    this.friends = [];
    this.conversations.clear();
    this.seenMessageIds.clear();
    this.seenOrder.length = 0;
    this.lastNotifiedByConv.clear();
    this.lastGlobalNotifiedAt = 0;
  }
  async handleEvent(event) {
    if (event.event === "signedOut") {
      this.clearSession();
      return false;
    }
    if (event.event === "conversation.updated") {
      this.updateConversation(event.data.conversation);
      return false;
    }
    if (event.event === "user.updated") {
      updateUser({ me: this.me, friends: this.friends }, [...this.conversations.values()], event.data.user);
      return false;
    }
    if (event.event === "friend.updated" || event.event === "friend.accepted") {
      updateFriend({ me: this.me, friends: this.friends }, [...this.conversations.values()], { ...event.data.friend });
      return false;
    }
    if (event.event === "friend.removed") {
      this.friends = this.friends.filter((friend) => friend.user_id !== event.data.user_id);
      return false;
    }
    if (event.event !== "message.new" && event.event !== "message.update") {
      return false;
    }
    const message = event.data.message;
    const me = this.me;
    if (!message || !me) return false;
    if (message.sender_id === me.id) return false;
    if (message.type === "system" || message.status !== "normal") return false;
    if (this.seenMessageIds.has(message.id)) return false;
    const conv = this.conversations.get(message.conversation_id);
    if (!conv) return false;
    const isDm = conv.type === "dm";
    const isGroupMention = conv.type === "group" && (message.mentions ? message.mentions.some((mention) => mention.user_id === me.id) : isMentioningUser(message.content, me));
    if (!isDm && !isGroupMention) return false;
    this.rememberMessageId(message.id);
    if (this.hasVisibleClient()) return false;
    let enabled = true;
    try {
      enabled = await this.isEnabled();
    } catch {
      enabled = true;
    }
    if (!enabled || this.me?.id !== me.id) return false;
    const ts = this.now();
    const lastConvAt = this.lastNotifiedByConv.get(conv.id) ?? 0;
    if (ts - lastConvAt < this.cooldownMs) return false;
    if (ts - this.lastGlobalNotifiedAt < this.globalMinIntervalMs) return false;
    this.lastNotifiedByConv.set(conv.id, ts);
    this.lastGlobalNotifiedAt = ts;
    const senderName = message.sender?.display_name || message.sender?.username || "\u65B0\u6D88\u606F";
    const preview = formatNotificationPreview(message, { me: this.me, members: conv.members, friends: this.friends });
    const title = isDm ? `Puresoft \xB7 ${senderName}` : `Puresoft \xB7 ${conv.title}`;
    const body = isDm ? preview : `${senderName}: ${preview}`;
    const tag = conv.id.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 16) || "chat";
    try {
      await this.deliver({ title, body, tag, group: "puresoft-chat" });
      return true;
    } catch (error) {
      this.log("warn: failed to deliver Windows toast: " + String(error));
      return false;
    }
  }
  rememberMessageId(id) {
    if (this.seenMessageIds.has(id)) return;
    this.seenMessageIds.add(id);
    this.seenOrder.push(id);
    if (this.seenOrder.length > 256) {
      const oldest = this.seenOrder.shift();
      if (oldest) this.seenMessageIds.delete(oldest);
    }
  }
};

// src/secure-store.ts
import { execFile as execFile3 } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmod, lstat as lstat2, mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify as promisify2 } from "node:util";

// src/types.ts
var EXTENSION_VERSION = "1.0.0";
var SERVER_NAME = "puresoft-chat";
var UI_RESOURCE_URI = "ui://puresoft-chat/main.html";
var EVENTS_RESOURCE_URI = "puresoft://events";
var UI_RESOURCE_MIME = "text/html;profile=mcp-app";
var DEFAULT_SERVER_URL = "https://kr.puresoft.dpdns.org/chat";
var CHAT_METHODS = [
  "chat.getBootstrap",
  "chat.getCachedBootstrap",
  "chat.cachedMessages",
  "chat.syncRoom",
  "chat.loginKey",
  "chat.logout",
  "chat.listContacts",
  "chat.searchUsers",
  "chat.sendFriendRequest",
  "chat.respondFriendRequest",
  "chat.removeFriend",
  "chat.openDM",
  "chat.createGroup",
  "chat.addGroupMembers",
  "chat.listMessages",
  "chat.sendMessage",
  "chat.recallMessage",
  "chat.markRead",
  "chat.sendTyping",
  "chat.uploadImage",
  "chat.readClipboardImages",
  "chat.discardClipboardImages",
  "chat.discardUpload",
  "chat.uploadAttachment",
  "chat.listStickers",
  "chat.saveSticker",
  "chat.deleteSticker",
  "chat.uploadSticker",
  "chat.getImageData",
  "chat.getVideoData",
  "chat.releaseVideo",
  "chat.getVideoUrl",
  "chat.getWorkspaceContext"
];
var POLL_EVENTS_TOOL = "puresoft_chat_pollEvents";
var SET_VISIBILITY_TOOL = "puresoft_chat_setVisibility";
var GET_BROKER_INFO_TOOL = "puresoft_chat_getBrokerInfo";
var PROBE_PUSH_TOOL = "puresoft_chat_probePush";
var TOOL_PREFIX = "puresoft_chat_";
function toMcpToolName(method) {
  return TOOL_PREFIX + method.slice("chat.".length);
}
function fromMcpToolName(toolName) {
  if (!toolName.startsWith(TOOL_PREFIX)) return void 0;
  const candidate = "chat." + toolName.slice(TOOL_PREFIX.length);
  return CHAT_METHODS.includes(candidate) ? candidate : void 0;
}

// src/secure-store.ts
var execFileAsync = promisify2(execFile3);
var DPAPI_FORMAT = "dpapi-v1";
var DPAPI_ENTROPY = "puresoft-chat-cowork:dpapi:v1";
var PS_DPAPI_PROTECT = Buffer.from([
  "Add-Type -AssemblyName System.Security",
  "$ms = New-Object System.IO.MemoryStream",
  "[Console]::OpenStandardInput().CopyTo($ms)",
  `$entropy = [System.Text.Encoding]::UTF8.GetBytes('${DPAPI_ENTROPY}')`,
  "$enc = [System.Security.Cryptography.ProtectedData]::Protect($ms.ToArray(), $entropy, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)",
  "[Console]::Out.Write([Convert]::ToBase64String($enc))"
].join("\n"), "utf16le").toString("base64");
var PS_DPAPI_UNPROTECT = Buffer.from([
  "Add-Type -AssemblyName System.Security",
  "$sr = New-Object System.IO.StreamReader([Console]::OpenStandardInput(), [System.Text.Encoding]::ASCII)",
  "$b64 = $sr.ReadToEnd().Trim()",
  "$bytes = [Convert]::FromBase64String($b64)",
  `$entropy = [System.Text.Encoding]::UTF8.GetBytes('${DPAPI_ENTROPY}')`,
  "$dec = [System.Security.Cryptography.ProtectedData]::Unprotect($bytes, $entropy, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)",
  "[Console]::Out.Write([Convert]::ToBase64String($dec))"
].join("\n"), "utf16le").toString("base64");
function runPowerShellHidden(encodedCommand, stdinData) {
  return new Promise((resolve3, reject) => {
    const child = execFile3("powershell.exe", [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-WindowStyle",
      "Hidden",
      "-EncodedCommand",
      encodedCommand
    ], {
      windowsHide: true,
      timeout: 2e4,
      maxBuffer: 8 * 1024 * 1024
    }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(`DPAPI command failed: ${stderr?.trim() || error.message}`));
        return;
      }
      resolve3(stdout.trim());
    });
    child.stdin?.on("error", () => {
    });
    child.stdin?.end(stdinData);
  });
}
function createWindowsDpapiCipher() {
  return {
    format: DPAPI_FORMAT,
    async protect(plaintextUtf8) {
      const encoded = await runPowerShellHidden(PS_DPAPI_PROTECT, Buffer.from(plaintextUtf8, "utf8"));
      if (!encoded) throw new Error("DPAPI protect returned empty payload");
      return encoded;
    },
    async unprotect(ciphertextBase64) {
      const b64Plain = await runPowerShellHidden(PS_DPAPI_UNPROTECT, Buffer.from(ciphertextBase64.trim(), "ascii"));
      return Buffer.from(b64Plain, "base64").toString("utf8");
    }
  };
}
var cachedWindowsSid;
async function getCurrentWindowsUserSid() {
  if (!cachedWindowsSid) {
    cachedWindowsSid = execFileAsync("whoami.exe", ["/user", "/fo", "csv", "/nh"], {
      windowsHide: true,
      timeout: 1e4
    }).then(({ stdout }) => {
      const match = stdout.match(/S-1-[0-9-]+/);
      if (!match) throw new Error("Unable to resolve current Windows user SID");
      return match[0];
    });
  }
  return cachedWindowsSid;
}
async function hardenWindowsAcl(targetPath, isDirectory) {
  const sid = await getCurrentWindowsUserSid();
  const grant = isDirectory ? "(OI)(CI)(F)" : "(F)";
  await execFileAsync("icacls.exe", [
    targetPath,
    "/inheritance:r",
    "/grant:r",
    `*S-1-5-18:${grant}`,
    `*${sid}:${grant}`
  ], {
    windowsHide: true,
    timeout: 1e4
  });
}
async function hardenPathPermissions(targetPath, isDirectory, platform = process.platform, windowsHardener = hardenWindowsAcl) {
  if (platform === "win32") {
    await windowsHardener(targetPath, isDirectory);
    return;
  }
  await chmod(targetPath, isDirectory ? 448 : 384);
}
async function atomicWriteJson(filePath, value, secure, hardener = (target, isDir) => hardenPathPermissions(target, isDir)) {
  await mkdir(dirname(filePath), { recursive: true, mode: 448 });
  const tempPath = `${filePath}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  const content = JSON.stringify(value, null, 2) + "\n";
  try {
    await writeFile(tempPath, content, { encoding: "utf8", mode: secure ? 384 : 420 });
    if (secure) await hardener(tempPath, false);
    await rename(tempPath, filePath);
    if (secure) await hardener(filePath, false);
  } catch (error) {
    await unlink(tempPath).catch(() => {
    });
    throw error;
  }
}
async function readJsonObject(filePath) {
  try {
    const raw = await readFile(filePath, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed;
    }
  } catch {
  }
  return {};
}
function extractStringEntries(record) {
  const entries = {};
  for (const [key, value] of Object.entries(record)) {
    if (key === "__format" || key === "payload") continue;
    if (typeof value === "string") entries[key] = value;
  }
  return entries;
}
var SecureDataStore = class {
  secretsPath;
  storagePath;
  settingsPath;
  platform;
  hardener;
  cipher;
  defaultServerUrl;
  log;
  settingsListeners = /* @__PURE__ */ new Set();
  dirHardened = false;
  secretsQueue = Promise.resolve();
  storageQueue = Promise.resolve();
  secretsCache;
  constructor(options) {
    const platform = options.platform ?? process.platform;
    this.platform = platform;
    this.secretsPath = join(options.dataDir, "secrets.json");
    this.storagePath = join(options.dataDir, "storage.json");
    this.settingsPath = join(options.dataDir, "settings.json");
    this.defaultServerUrl = options.defaultServerUrl || DEFAULT_SERVER_URL;
    this.log = options.log ?? (() => {
    });
    this.hardener = options.hardenAcl ?? ((target, isDir) => hardenPathPermissions(target, isDir, platform));
    if (options.cipher === false) {
      this.cipher = void 0;
    } else if (options.cipher) {
      this.cipher = options.cipher;
    } else if (platform === "win32") {
      this.cipher = createWindowsDpapiCipher();
    }
    this.dataDir = options.dataDir;
  }
  dataDir;
  get encryptionFormat() {
    return this.cipher?.format ?? null;
  }
  async ensureHardenedDir() {
    if (this.dirHardened) return;
    await mkdir(this.dataDir, { recursive: true, mode: 448 });
    try {
      await this.hardener(this.dataDir, true);
    } catch (error) {
      this.log("warn: failed to harden data directory ACL: " + String(error));
    }
    this.dirHardened = true;
  }
  async writeSecretsMap(entries) {
    await this.ensureHardenedDir();
    if (this.cipher) {
      const payload = await this.cipher.protect(JSON.stringify(entries));
      await atomicWriteJson(this.secretsPath, {
        __format: this.cipher.format,
        payload
      }, true, this.hardener);
    } else {
      await atomicWriteJson(this.secretsPath, entries, true, this.hardener);
    }
    try {
      const info = await stat(this.secretsPath);
      this.secretsCache = { mtimeMs: info.mtimeMs, size: info.size, entries: { ...entries } };
    } catch {
      this.secretsCache = void 0;
    }
  }
  async readSecretsMap(allowMigrate) {
    let info;
    try {
      info = await lstat2(this.secretsPath);
    } catch {
      this.secretsCache = void 0;
      return {};
    }
    if (!info.isFile()) throw new Error("Expected a regular secrets file");
    if (allowMigrate && this.platform !== "win32" && (info.mode & 127) !== 0) {
      await this.hardener(this.secretsPath, false);
    }
    if (this.secretsCache && this.secretsCache.mtimeMs === info.mtimeMs && this.secretsCache.size === info.size) {
      return { ...this.secretsCache.entries };
    }
    const parsed = await readJsonObject(this.secretsPath);
    if (parsed.__format === DPAPI_FORMAT && typeof parsed.payload === "string") {
      if (!this.cipher) {
        this.log("warn: secrets.json is DPAPI-encrypted but cipher is unavailable");
        return {};
      }
      try {
        const plain = await this.cipher.unprotect(parsed.payload);
        const decoded = JSON.parse(plain);
        const entries = decoded && typeof decoded === "object" && !Array.isArray(decoded) ? extractStringEntries(decoded) : {};
        this.secretsCache = { mtimeMs: info.mtimeMs, size: info.size, entries: { ...entries } };
        return entries;
      } catch (error) {
        this.log("warn: failed to decrypt DPAPI secrets.json: " + String(error));
        return {};
      }
    }
    const legacyEntries = extractStringEntries(parsed);
    if (allowMigrate && this.cipher && Object.keys(legacyEntries).length > 0) {
      try {
        await this.writeSecretsMap(legacyEntries);
        this.log("migrated legacy plaintext secrets.json to " + this.cipher.format);
      } catch (error) {
        this.log("warn: failed to migrate legacy secrets.json to DPAPI: " + String(error));
        this.secretsCache = { mtimeMs: info.mtimeMs, size: info.size, entries: { ...legacyEntries } };
      }
      return { ...legacyEntries };
    }
    this.secretsCache = { mtimeMs: info.mtimeMs, size: info.size, entries: { ...legacyEntries } };
    return legacyEntries;
  }
  secrets = {
    get: async (key) => {
      const task = this.secretsQueue.then(async () => {
        const entries = await this.readSecretsMap(true);
        return entries[key];
      });
      this.secretsQueue = task.then(() => {
      }, () => {
      });
      return task;
    },
    set: async (key, value) => {
      const task = this.secretsQueue.then(async () => {
        const entries = await this.readSecretsMap(false);
        entries[key] = value;
        await this.writeSecretsMap(entries);
      });
      this.secretsQueue = task.catch(() => {
      });
      return task;
    },
    delete: async (key) => {
      const task = this.secretsQueue.then(async () => {
        const entries = await this.readSecretsMap(false);
        if (!(key in entries)) return;
        delete entries[key];
        await this.writeSecretsMap(entries);
      });
      this.secretsQueue = task.catch(() => {
      });
      return task;
    }
  };
  storage = {
    get: async (key) => {
      await this.storageQueue;
      const data = await readJsonObject(this.storagePath);
      return key in data ? data[key] : void 0;
    },
    set: async (key, value) => {
      const task = this.storageQueue.then(async () => {
        await this.ensureHardenedDir();
        const data = await readJsonObject(this.storagePath);
        data[key] = value;
        await atomicWriteJson(this.storagePath, data, false, this.hardener);
      });
      this.storageQueue = task.catch(() => {
      });
      return task;
    },
    delete: async (key) => {
      const task = this.storageQueue.then(async () => {
        await this.ensureHardenedDir();
        const data = await readJsonObject(this.storagePath);
        if (!(key in data)) return;
        delete data[key];
        await atomicWriteJson(this.storagePath, data, false, this.hardener);
      });
      this.storageQueue = task.catch(() => {
      });
      return task;
    }
  };
  settings = {
    get: async (key) => {
      const data = await readJsonObject(this.settingsPath);
      if (key in data) return data[key];
      if (key === "serverUrl") return this.defaultServerUrl;
      return void 0;
    },
    set: async (key, value) => {
      await this.ensureHardenedDir();
      const data = await readJsonObject(this.settingsPath);
      data[key] = value;
      await atomicWriteJson(this.settingsPath, data, false, this.hardener);
      for (const listener of this.settingsListeners) listener({ key });
    },
    onDidChange: (listener) => {
      this.settingsListeners.add(listener);
      return () => {
        this.settingsListeners.delete(listener);
      };
    }
  };
};

// src/broker.ts
var BROKER_META_FILE = "broker.json";
var BROKER_LOCK_FILE = "broker.lock";
var DEFAULT_VISIBILITY_LEASE_MS = 4e4;
var DEFAULT_IDLE_SIGNED_OUT_MS = 3e4;
var DEFAULT_IDLE_SIGNED_IN_MS = 30 * 60 * 1e3;
var AUTH_TIMEOUT_MS = 5e3;
var LOCK_STALE_MS = 15e3;
function resolveUserIdentity() {
  try {
    const info = userInfo();
    if (info.username) return info.username.toLowerCase();
  } catch {
  }
  return (process.env.USERNAME || process.env.USER || "user").toLowerCase();
}
function computeBrokerPipePath(dataDir, userIdentity = resolveUserIdentity(), platform = process.platform) {
  const normalizedDir = platform === "win32" ? resolve(dataDir).toLowerCase() : resolve(dataDir);
  if (platform === "win32") {
    const hash = createHash3("sha256").update(`${userIdentity}\0${normalizedDir}`).digest("hex").slice(0, 24);
    return `\\\\.\\pipe\\puresoft-chat-cowork-${hash}`;
  }
  return join2(normalizedDir, "broker.sock");
}
function parseSemver(version) {
  const match = version.trim().match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!match) return [0, 0, 0];
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}
function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
  }
  return 0;
}
function shouldReplaceBroker(running, incoming) {
  const cmp = compareSemver(incoming.buildVersion, running.buildVersion);
  if (cmp > 0) return true;
  if (cmp < 0) return false;
  if (incoming.buildHash && running.buildHash && incoming.buildHash !== running.buildHash) {
    return incoming.buildTime >= running.buildTime;
  }
  return false;
}
function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    const code = error?.code;
    return code === "EPERM";
  }
}
function safeTokenEquals(a, b) {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return timingSafeEqual(bufA, bufB);
}
function serializeError(error) {
  const err = error;
  return {
    error: err instanceof Error ? err.message : String(err?.message ?? error),
    ...typeof err?.code === "string" ? { code: err.code } : {},
    ...typeof err?.retryAfterMs === "number" ? { retryAfterMs: err.retryAfterMs } : {}
  };
}
function deserializeError(res) {
  const error = new Error(res.error || "Broker RPC failed");
  if (res.code) error.code = res.code;
  if (typeof res.retryAfterMs === "number") error.retryAfterMs = res.retryAfterMs;
  return error;
}
async function readBrokerMetadata(dataDir) {
  try {
    const raw = await readFile2(join2(dataDir, BROKER_META_FILE), "utf8");
    const parsed = JSON.parse(raw);
    if (typeof parsed?.pid === "number" && typeof parsed?.pipePath === "string" && typeof parsed?.token === "string" && typeof parsed?.buildVersion === "string" && typeof parsed?.buildHash === "string") {
      return {
        pid: parsed.pid,
        pipePath: parsed.pipePath,
        token: parsed.token,
        buildVersion: parsed.buildVersion,
        buildHash: parsed.buildHash,
        buildTime: typeof parsed.buildTime === "number" ? parsed.buildTime : 0,
        startedAt: typeof parsed.startedAt === "string" ? parsed.startedAt : (/* @__PURE__ */ new Date(0)).toISOString()
      };
    }
  } catch {
  }
  return null;
}
function delay(ms) {
  return new Promise((resolveFn) => setTimeout(resolveFn, ms));
}
var DirectChatBackend = class {
  handlers = /* @__PURE__ */ new Map();
  queue;
  stopWorker;
  notifier;
  updateListeners = /* @__PURE__ */ new Set();
  buildIdentity;
  mode;
  getClientCounts;
  startedAt = (/* @__PURE__ */ new Date()).toISOString();
  log;
  signedIn = false;
  wsState = "disconnected";
  directVisible = false;
  closed = false;
  constructor(options) {
    this.log = options.log ?? (() => {
    });
    this.mode = options.mode ?? "direct";
    this.buildIdentity = options.buildIdentity ?? {
      buildVersion: EXTENSION_VERSION,
      buildHash: "dev",
      buildTime: 0
    };
    this.getClientCounts = options.getClientCounts ?? (() => ({
      clientCount: 1,
      visibleClientCount: this.directVisible ? 1 : 0
    }));
    this.notifier = new BackgroundToastNotifier({
      hasVisibleClient: options.hasVisibleClient ?? (() => this.directVisible),
      isEnabled: async () => await options.store.settings.get("notifications") !== false,
      deliver: options.deliverToast,
      log: this.log
    });
    this.queue = new ChatEventQueue({
      coalesceMs: options.eventCoalesceMs ?? 16,
      onNotify: () => {
        if (this.closed) return;
        for (const listener of this.updateListeners) {
          try {
            listener();
          } catch {
          }
        }
      }
    });
    const orcaApi = {
      storage: options.store.storage,
      secrets: options.store.secrets,
      settings: {
        get: (key) => options.store.settings.get(key),
        onDidChange: (listener) => options.store.settings.onDidChange(listener)
      },
      panels: {
        handle: (name, handler) => {
          this.handlers.set(name, handler);
        },
        post: (_panelId, rawEvent) => {
          const event = rawEvent;
          this.observeEvent(event);
          this.queue.push(event);
        }
      },
      host: {
        call: async (method) => {
          if (method === "workspace.readContext") {
            return await options.readWorkspaceContext?.() ?? null;
          }
          return null;
        }
      },
      log: (message) => this.log(message)
    };
    this.stopWorker = startChatWorker(
      orcaApi,
      options.createUserClient,
      "Tuanjie Cowork \xB7 Puresoft Chat"
    );
    void this.invoke("chat.getCachedBootstrap", {}).catch(() => {
    });
  }
  get eventQueue() {
    return this.queue;
  }
  get isSignedIn() {
    return this.signedIn;
  }
  get toastNotifier() {
    return this.notifier;
  }
  observeEvent(event) {
    if (event.event === "state") {
      this.wsState = event.data;
      if (event.data !== "disconnected") this.signedIn = true;
    } else if (event.event === "connected") {
      this.wsState = "connected";
      this.signedIn = true;
    } else if (event.event === "signedOut") {
      this.signedIn = false;
      this.wsState = "disconnected";
    }
    void this.notifier.handleEvent(event).catch(() => {
    });
  }
  async invoke(method, args) {
    const handler = this.handlers.get(method);
    if (!handler) {
      throw new Error(`Handler not registered for ${method}`);
    }
    const result = await handler(args);
    this.observeRpcResult(method, result);
    return result === void 0 ? null : result;
  }
  observeRpcResult(method, result) {
    if (method === "chat.getBootstrap" || method === "chat.loginKey") {
      const boot = result;
      if (boot?.status === "signedIn") {
        this.signedIn = true;
        this.wsState = boot.ws;
        this.notifier.updateBootstrap(boot.me, boot.conversations, boot.friends);
      } else if (boot?.status === "signedOut") {
        this.signedIn = false;
        this.wsState = "disconnected";
        this.notifier.clearSession();
      }
    } else if (method === "chat.listContacts") {
      this.notifier.updateFriends(result.friends);
    } else if (method === "chat.getCachedBootstrap") {
      const cached = result;
      if (cached?.status === "signedIn") {
        this.signedIn = true;
        this.wsState = cached.ws;
        this.notifier.updateBootstrap(cached.me, cached.conversations);
      }
    } else if (method === "chat.logout") {
      this.signedIn = false;
      this.wsState = "disconnected";
      this.notifier.clearSession();
    } else if (method === "chat.openDM" || method === "chat.createGroup") {
      const conv = result;
      if (conv?.id) this.notifier.updateConversation(conv);
    }
  }
  async pollEvents(afterSeq, expectedEpoch) {
    return this.queue.poll(afterSeq, expectedEpoch);
  }
  async subscribeEvents(onUpdate) {
    this.updateListeners.add(onUpdate);
    this.queue.subscribe(EVENTS_RESOURCE_URI);
    return async () => {
      this.updateListeners.delete(onUpdate);
      if (this.updateListeners.size === 0) {
        this.queue.unsubscribe(EVENTS_RESOURCE_URI);
      }
    };
  }
  async setVisibility(visible) {
    this.directVisible = visible;
  }
  async getBrokerInfo() {
    const counts = this.getClientCounts();
    return {
      mode: this.mode,
      pid: process.pid,
      ...this.buildIdentity,
      clientCount: counts.clientCount,
      visibleClientCount: counts.visibleClientCount,
      signedIn: this.signedIn,
      wsState: this.wsState,
      eventCursor: this.queue.cursor,
      eventEpoch: this.queue.epoch,
      startedAt: this.startedAt
    };
  }
  async probePush() {
    const state = this.wsState === "connected" || this.wsState === "connecting" || this.wsState === "reconnecting" ? this.wsState : "disconnected";
    const cursor = this.queue.push({ event: "state", data: state });
    return { cursor, epoch: this.queue.epoch };
  }
  async close() {
    if (this.closed) return;
    this.closed = true;
    this.updateListeners.clear();
    this.queue.dispose();
    await this.stopWorker();
  }
};
var LocalChatBroker = class {
  store;
  buildIdentity;
  pipePath;
  hardener;
  token = randomBytes2(32).toString("hex");
  visibilityLeaseMs;
  idleSignedOutMs;
  idleSignedInMs;
  ownershipCheckMs;
  onShutdown;
  log;
  backend;
  clients = /* @__PURE__ */ new Map();
  server;
  unsubscribeBackend;
  idleTimer;
  ownershipTimer;
  closed = false;
  started = false;
  startedAt = (/* @__PURE__ */ new Date()).toISOString();
  constructor(options) {
    this.store = options.store;
    this.buildIdentity = options.buildIdentity;
    this.pipePath = options.pipePath ?? computeBrokerPipePath(options.store.dataDir);
    this.hardener = options.hardenAcl ?? ((target, isDir) => hardenPathPermissions(target, isDir));
    this.visibilityLeaseMs = options.visibilityLeaseMs ?? DEFAULT_VISIBILITY_LEASE_MS;
    this.idleSignedOutMs = options.idleSignedOutMs ?? DEFAULT_IDLE_SIGNED_OUT_MS;
    this.idleSignedInMs = options.idleSignedInMs ?? DEFAULT_IDLE_SIGNED_IN_MS;
    this.ownershipCheckMs = options.ownershipCheckMs ?? 1e4;
    this.onShutdown = options.onShutdown;
    this.log = options.log ?? (() => {
    });
    this.backend = new DirectChatBackend({
      store: options.store,
      buildIdentity: options.buildIdentity,
      createUserClient: options.createUserClient,
      deliverToast: options.deliverToast,
      hasVisibleClient: () => this.countVisibleClients() > 0,
      eventCoalesceMs: options.eventCoalesceMs ?? 16,
      log: this.log,
      mode: "broker",
      getClientCounts: () => ({
        clientCount: this.countAuthenticatedClients(),
        visibleClientCount: this.countVisibleClients()
      })
    });
  }
  get endpoint() {
    return this.pipePath;
  }
  get authToken() {
    return this.token;
  }
  get chatBackend() {
    return this.backend;
  }
  countAuthenticatedClients() {
    let count = 0;
    for (const client of this.clients.values()) {
      if (client.authenticated) count++;
    }
    return count;
  }
  countVisibleClients() {
    const now = Date.now();
    let count = 0;
    for (const client of this.clients.values()) {
      if (client.authenticated && client.visible && now - client.visibleUpdatedAt <= this.visibilityLeaseMs) {
        count++;
      }
    }
    return count;
  }
  broadcastEventsUpdated() {
    if (this.closed) return;
    const payload = JSON.stringify({
      type: "notify",
      method: "events.updated",
      params: {
        cursor: this.backend.eventQueue.cursor,
        epoch: this.backend.eventQueue.epoch
      }
    }) + "\n";
    for (const client of this.clients.values()) {
      if (!client.authenticated || !client.subscribed || client.socket.destroyed) continue;
      try {
        client.socket.write(payload);
      } catch {
      }
    }
  }
  scheduleIdleCheck() {
    clearTimeout(this.idleTimer);
    this.idleTimer = void 0;
    if (this.closed || this.countAuthenticatedClients() > 0) return;
    const timeoutMs = this.backend.isSignedIn ? this.idleSignedInMs : this.idleSignedOutMs;
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return;
    this.idleTimer = setTimeout(() => {
      if (this.closed || this.countAuthenticatedClients() > 0) return;
      this.log(`idle timeout (${timeoutMs}ms) reached with 0 clients; exiting`);
      void this.close("idle");
    }, timeoutMs);
    this.idleTimer.unref?.();
  }
  async start() {
    if (this.started) {
      return {
        pid: process.pid,
        pipePath: this.pipePath,
        token: this.token,
        ...this.buildIdentity,
        startedAt: this.startedAt
      };
    }
    await mkdir2(this.store.dataDir, { recursive: true, mode: 448 });
    await this.hardener(this.store.dataDir, true).catch((err) => {
      this.log("warn: failed to harden broker dataDir ACL: " + String(err));
    });
    if (process.platform !== "win32" && existsSync(this.pipePath)) {
      const alive = await probeSocketAlive(this.pipePath, 500);
      if (!alive) {
        await unlink2(this.pipePath).catch(() => {
        });
      }
    }
    const server = net.createServer((socket) => this.handleConnection(socket));
    await new Promise((resolveFn, rejectFn) => {
      const onError = (err) => rejectFn(err);
      server.once("error", onError);
      server.listen(this.pipePath, () => {
        server.off("error", onError);
        resolveFn();
      });
    });
    if (process.platform !== "win32") {
      await chmod2(this.pipePath, 384).catch(() => {
      });
    }
    this.server = server;
    this.started = true;
    this.unsubscribeBackend = await this.backend.subscribeEvents(() => {
      this.broadcastEventsUpdated();
    });
    const metadata = {
      pid: process.pid,
      pipePath: this.pipePath,
      token: this.token,
      ...this.buildIdentity,
      startedAt: this.startedAt
    };
    await atomicWriteJson(join2(this.store.dataDir, BROKER_META_FILE), metadata, true, this.hardener);
    this.scheduleIdleCheck();
    if (this.ownershipCheckMs > 0) {
      this.ownershipTimer = setInterval(() => {
        void this.verifyOwnership();
      }, this.ownershipCheckMs);
      this.ownershipTimer.unref?.();
    }
    return metadata;
  }
  async verifyOwnership() {
    if (this.closed) return;
    const meta = await readBrokerMetadata(this.store.dataDir);
    if (!meta || meta.pid !== process.pid || !safeTokenEquals(meta.token, this.token)) {
      this.log("broker metadata removed or replaced by another instance; exiting");
      void this.close("superseded");
    }
  }
  handleConnection(socket) {
    const connId = randomUUID4();
    const conn = {
      id: connId,
      socket,
      authenticated: false,
      subscribed: false,
      visible: false,
      visibleUpdatedAt: 0
    };
    this.clients.set(connId, conn);
    conn.authTimer = setTimeout(() => {
      if (!conn.authenticated) {
        this.log(`closing unauthenticated IPC connection ${connId}`);
        socket.destroy();
      }
    }, AUTH_TIMEOUT_MS);
    conn.authTimer.unref?.();
    const rl = createInterface({ input: socket, crlfDelay: Infinity });
    const write = (msg) => {
      if (socket.destroyed) return;
      try {
        socket.write(JSON.stringify(msg) + "\n");
      } catch {
      }
    };
    rl.on("line", (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let parsed;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        socket.destroy();
        return;
      }
      if (parsed.type !== "req" || typeof parsed.id !== "number" || typeof parsed.method !== "string") {
        socket.destroy();
        return;
      }
      const reqId = parsed.id;
      const method = parsed.method;
      const params = parsed.params && typeof parsed.params === "object" && !Array.isArray(parsed.params) ? parsed.params : {};
      if (!conn.authenticated) {
        if (method !== "broker.auth" || typeof params.token !== "string" || !safeTokenEquals(params.token, this.token)) {
          write({ type: "res", id: reqId, ok: false, error: "Unauthorized", code: "UNAUTHORIZED" });
          socket.destroy();
          return;
        }
        conn.authenticated = true;
        clearTimeout(conn.authTimer);
        conn.authTimer = void 0;
        clearTimeout(this.idleTimer);
        this.idleTimer = void 0;
        void this.backend.getBrokerInfo().then((info) => {
          write({ type: "res", id: reqId, ok: true, data: info });
        });
        return;
      }
      void this.dispatchClientRequest(conn, method, params).then((data) => {
        write({ type: "res", id: reqId, ok: true, data: data === void 0 ? null : data });
      }).catch((error) => {
        write({ type: "res", id: reqId, ok: false, ...serializeError(error) });
      });
    });
    const cleanup = () => {
      clearTimeout(conn.authTimer);
      rl.close();
      this.clients.delete(connId);
      this.scheduleIdleCheck();
    };
    socket.on("close", cleanup);
    socket.on("error", () => {
      socket.destroy();
    });
  }
  async dispatchClientRequest(conn, method, params) {
    switch (method) {
      case "broker.ping":
        return { ok: true, pid: process.pid };
      case "broker.getInfo":
        return this.backend.getBrokerInfo();
      case "broker.subscribe":
        conn.subscribed = true;
        return { cursor: this.backend.eventQueue.cursor, epoch: this.backend.eventQueue.epoch };
      case "broker.unsubscribe":
        conn.subscribed = false;
        conn.visible = false;
        return { ok: true };
      case "broker.setVisibility": {
        const visible = Boolean(params.visible);
        conn.visible = visible;
        conn.visibleUpdatedAt = visible ? Date.now() : 0;
        conn.activeConversationId = typeof params.activeConversationId === "string" ? params.activeConversationId : void 0;
        return { ok: true, visibleClientCount: this.countVisibleClients() };
      }
      case "broker.pollEvents": {
        const afterSeq = typeof params.afterSeq === "number" && Number.isSafeInteger(params.afterSeq) && params.afterSeq >= 0 ? params.afterSeq : 0;
        const expectedEpoch = typeof params.epoch === "string" ? params.epoch : void 0;
        return this.backend.pollEvents(afterSeq, expectedEpoch);
      }
      case "broker.probePush":
        return this.backend.probePush();
      case "broker.rpc": {
        const rpcMethod = typeof params.method === "string" ? params.method : "";
        const args = params.args && typeof params.args === "object" && !Array.isArray(params.args) ? params.args : {};
        if (!rpcMethod) throw new Error("Missing RPC method");
        return this.backend.invoke(rpcMethod, args);
      }
      case "broker.shutdown": {
        const reason = typeof params.reason === "string" ? params.reason : "shutdown";
        this.log(`received broker.shutdown (reason=${reason}); shutting down gracefully`);
        setTimeout(() => {
          void this.close(reason);
        }, 10);
        return { ok: true, pid: process.pid };
      }
      default:
        throw new Error(`Unknown broker method: ${method}`);
    }
  }
  async close(reason = "close") {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.idleTimer);
    clearInterval(this.ownershipTimer);
    const closingNote = JSON.stringify({ type: "notify", method: "broker.closing", params: { reason } }) + "\n";
    for (const conn of this.clients.values()) {
      clearTimeout(conn.authTimer);
      if (!conn.socket.destroyed) {
        try {
          conn.socket.write(closingNote);
        } catch {
        }
        conn.socket.end();
        conn.socket.destroy();
      }
    }
    this.clients.clear();
    if (this.unsubscribeBackend) {
      await this.unsubscribeBackend().catch(() => {
      });
      this.unsubscribeBackend = void 0;
    }
    if (this.server) {
      const srv = this.server;
      this.server = void 0;
      await new Promise((resolveFn) => srv.close(() => resolveFn()));
    }
    const meta = await readBrokerMetadata(this.store.dataDir);
    if (meta && meta.pid === process.pid && safeTokenEquals(meta.token, this.token)) {
      await unlink2(join2(this.store.dataDir, BROKER_META_FILE)).catch(() => {
      });
    }
    if (process.platform !== "win32") {
      await unlink2(this.pipePath).catch(() => {
      });
    }
    await this.backend.close().catch(() => {
    });
    this.onShutdown?.(reason);
  }
};
function probeSocketAlive(pipePath, timeoutMs) {
  return new Promise((resolveFn) => {
    const socket = net.connect(pipePath);
    const timer = setTimeout(() => {
      socket.destroy();
      resolveFn(false);
    }, timeoutMs);
    socket.once("connect", () => {
      clearTimeout(timer);
      socket.destroy();
      resolveFn(true);
    });
    socket.once("error", () => {
      clearTimeout(timer);
      socket.destroy();
      resolveFn(false);
    });
  });
}
var BrokerIpcClient = class {
  dataDir;
  serverUrl;
  buildIdentity;
  brokerScriptPath;
  brokerExecArgv;
  brokerExtraArgs;
  spawnEnv;
  connectTimeoutMs;
  startupTimeoutMs;
  log;
  clientId = randomUUID4();
  updateListeners = /* @__PURE__ */ new Set();
  pending = /* @__PURE__ */ new Map();
  socket;
  rl;
  connecting;
  reconnectTimer;
  reconnectAttempts = 0;
  nextId = 1;
  subscribed = false;
  visible = false;
  activeConversationId;
  closed = false;
  constructor(options) {
    this.dataDir = resolve(options.dataDir);
    this.serverUrl = options.serverUrl;
    this.buildIdentity = options.buildIdentity;
    this.brokerScriptPath = options.brokerScriptPath;
    this.brokerExecArgv = options.brokerExecArgv ?? [];
    this.brokerExtraArgs = options.brokerExtraArgs ?? [];
    this.spawnEnv = options.spawnEnv;
    this.connectTimeoutMs = options.connectTimeoutMs ?? 3e3;
    this.startupTimeoutMs = options.startupTimeoutMs ?? 12e3;
    this.log = options.log ?? (() => {
    });
  }
  rejectAllPending(reason) {
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new Error(reason));
    }
    this.pending.clear();
  }
  detachSocket(triggerReconnect) {
    const oldSocket = this.socket;
    const oldRl = this.rl;
    this.socket = void 0;
    this.rl = void 0;
    oldRl?.close();
    if (oldSocket && !oldSocket.destroyed) oldSocket.destroy();
    this.rejectAllPending("Broker IPC connection closed");
    if (triggerReconnect && !this.closed && this.subscribed) {
      this.scheduleReconnect();
    }
  }
  scheduleReconnect() {
    if (this.closed || this.reconnectTimer || this.socket) return;
    const waitMs = Math.min(2500, 150 * 2 ** this.reconnectAttempts++);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = void 0;
      if (this.closed || this.socket) return;
      void this.ensureConnected().then(() => {
        this.emitUpdate();
      }).catch(() => {
        this.scheduleReconnect();
      });
    }, waitMs);
    this.reconnectTimer.unref?.();
  }
  emitUpdate() {
    for (const listener of this.updateListeners) {
      try {
        listener();
      } catch {
      }
    }
  }
  sendRawOnSocket(socket, method, params, timeoutMs) {
    const id = this.nextId++;
    return new Promise((resolveFn, rejectFn) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        rejectFn(new Error(`Broker IPC request timed out: ${method}`));
      }, timeoutMs);
      timer.unref?.();
      this.pending.set(id, {
        resolve: (val) => resolveFn(val),
        reject: rejectFn,
        timer
      });
      try {
        socket.write(JSON.stringify({ type: "req", id, method, params }) + "\n");
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        rejectFn(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }
  attachSocket(socket) {
    this.socket = socket;
    const rl = createInterface({ input: socket, crlfDelay: Infinity });
    this.rl = rl;
    rl.on("line", (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let parsed;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        return;
      }
      if (parsed.type === "res" && typeof parsed.id === "number") {
        const entry = this.pending.get(parsed.id);
        if (!entry) return;
        this.pending.delete(parsed.id);
        clearTimeout(entry.timer);
        if (parsed.ok) entry.resolve(parsed.data);
        else entry.reject(deserializeError(parsed));
        return;
      }
      if (parsed.type === "notify") {
        if (parsed.method === "events.updated") {
          this.emitUpdate();
        } else if (parsed.method === "broker.closing") {
          this.log("broker announced shutdown; will reconnect on demand");
        }
      }
    });
    const onDrop = () => {
      if (this.socket === socket) {
        this.detachSocket(true);
      }
    };
    socket.on("close", onDrop);
    socket.on("error", () => {
      socket.destroy();
    });
  }
  async tryConnectExisting() {
    const meta = await readBrokerMetadata(this.dataDir);
    if (!meta) return { status: "unavailable" };
    if (!isProcessAlive(meta.pid)) return { status: "unavailable" };
    let socket;
    try {
      socket = await new Promise((resolveFn, rejectFn) => {
        const sock = net.connect(meta.pipePath);
        const timer = setTimeout(() => {
          sock.destroy();
          rejectFn(new Error("connect timeout"));
        }, this.connectTimeoutMs);
        sock.once("connect", () => {
          clearTimeout(timer);
          resolveFn(sock);
        });
        sock.once("error", (err) => {
          clearTimeout(timer);
          sock.destroy();
          rejectFn(err);
        });
      });
    } catch {
      return { status: "unavailable" };
    }
    this.attachSocket(socket);
    try {
      const info = await this.sendRawOnSocket(
        socket,
        "broker.auth",
        {
          token: meta.token,
          clientId: this.clientId,
          pid: process.pid,
          ...this.buildIdentity
        },
        this.connectTimeoutMs
      );
      if (shouldReplaceBroker(info, this.buildIdentity)) {
        this.log(
          `running broker (pid=${info.pid}, v=${info.buildVersion}, hash=${info.buildHash}) is outdated compared to (v=${this.buildIdentity.buildVersion}, hash=${this.buildIdentity.buildHash}); requesting upgrade`
        );
        await this.sendRawOnSocket(socket, "broker.shutdown", {
          reason: "upgrade",
          targetVersion: this.buildIdentity.buildVersion,
          targetHash: this.buildIdentity.buildHash
        }, 2e3).catch(() => {
        });
        this.detachSocket(false);
        await this.waitForBrokerExit(info.pid, 3500);
        return { status: "outdated", info };
      }
      this.reconnectAttempts = 0;
      return { status: "connected", info };
    } catch {
      this.detachSocket(false);
      return { status: "unavailable" };
    }
  }
  async waitForBrokerExit(pid, timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (!isProcessAlive(pid)) return;
      await delay(60);
    }
  }
  async tryAcquireLock() {
    await mkdir2(this.dataDir, { recursive: true, mode: 448 });
    const lockPath = join2(this.dataDir, BROKER_LOCK_FILE);
    try {
      const handle = await open2(lockPath, "wx", 384);
      try {
        await handle.writeFile(JSON.stringify({ pid: process.pid, createdAt: Date.now() }), "utf8");
      } finally {
        await handle.close();
      }
      return true;
    } catch (error) {
      const code = error?.code;
      if (code !== "EEXIST") throw error;
      try {
        const [raw, info] = await Promise.all([readFile2(lockPath, "utf8"), stat2(lockPath)]);
        let ownerAlive = false;
        try {
          const parsed = JSON.parse(raw);
          if (typeof parsed.pid === "number") ownerAlive = isProcessAlive(parsed.pid);
        } catch {
          ownerAlive = false;
        }
        if (!ownerAlive || Date.now() - info.mtimeMs > LOCK_STALE_MS) {
          await unlink2(lockPath).catch(() => {
          });
        }
      } catch {
      }
      return false;
    }
  }
  async releaseLock() {
    await unlink2(join2(this.dataDir, BROKER_LOCK_FILE)).catch(() => {
    });
  }
  spawnBrokerProcess() {
    const args = [
      ...this.brokerExecArgv,
      this.brokerScriptPath,
      "--broker",
      "--data-dir",
      this.dataDir,
      "--server-url",
      this.serverUrl,
      ...this.brokerExtraArgs
    ];
    const child = spawn(process.execPath, args, {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
      env: this.spawnEnv ? { ...process.env, ...this.spawnEnv } : process.env
    });
    child.unref();
    return child;
  }
  async ensureConnected() {
    if (this.closed) throw new Error("Broker client closed");
    if (this.socket && !this.socket.destroyed) return;
    if (this.connecting) return this.connecting;
    this.connecting = this.connectOrStart().finally(() => {
      this.connecting = void 0;
    });
    return this.connecting;
  }
  async restoreSessionState() {
    if (!this.socket || this.socket.destroyed) return;
    if (this.subscribed) {
      await this.sendRawOnSocket(this.socket, "broker.subscribe", {}, this.connectTimeoutMs);
    }
    if (this.visible) {
      await this.sendRawOnSocket(this.socket, "broker.setVisibility", {
        visible: true,
        ...this.activeConversationId ? { activeConversationId: this.activeConversationId } : {}
      }, this.connectTimeoutMs).catch(() => {
      });
    }
  }
  async connectOrStart() {
    const deadline = Date.now() + this.startupTimeoutMs;
    while (Date.now() < deadline) {
      if (this.closed) throw new Error("Broker client closed");
      const attempt = await this.tryConnectExisting();
      if (attempt.status === "connected") {
        await this.restoreSessionState();
        return;
      }
      const gotLock = await this.tryAcquireLock();
      if (!gotLock) {
        await delay(60 + Math.floor(Math.random() * 60));
        continue;
      }
      try {
        const secondCheck = await this.tryConnectExisting();
        if (secondCheck.status === "connected") {
          await this.restoreSessionState();
          return;
        }
        const child = this.spawnBrokerProcess();
        let childExitedEarly = false;
        child.once("exit", () => {
          childExitedEarly = true;
        });
        const waitUntil = Math.min(deadline, Date.now() + 8e3);
        while (Date.now() < waitUntil) {
          if (this.closed) throw new Error("Broker client closed");
          const readyAttempt = await this.tryConnectExisting();
          if (readyAttempt.status === "connected") {
            await this.restoreSessionState();
            return;
          }
          if (childExitedEarly) {
            await delay(80);
            const retryAfterExit = await this.tryConnectExisting();
            if (retryAfterExit.status === "connected") {
              await this.restoreSessionState();
              return;
            }
            break;
          }
          await delay(60);
        }
      } finally {
        await this.releaseLock();
      }
    }
    throw new Error(`Unable to connect to or start local Puresoft Chat broker within ${this.startupTimeoutMs}ms`);
  }
  async request(method, params, timeoutMs = 6e4) {
    await this.ensureConnected();
    const sock = this.socket;
    if (!sock || sock.destroyed) {
      throw new Error("Broker IPC connection unavailable");
    }
    try {
      return await this.sendRawOnSocket(sock, method, params, timeoutMs);
    } catch (error) {
      const isConnectionDrop = !this.socket || this.socket.destroyed;
      if (isConnectionDrop && !this.closed && method !== "broker.rpc") {
        await this.ensureConnected();
        if (this.socket && !this.socket.destroyed) {
          return this.sendRawOnSocket(this.socket, method, params, timeoutMs);
        }
      }
      throw error;
    }
  }
  async invoke(method, args) {
    return this.request("broker.rpc", { method, args }, 125e3);
  }
  async pollEvents(afterSeq, expectedEpoch) {
    return this.request("broker.pollEvents", {
      afterSeq,
      ...expectedEpoch ? { epoch: expectedEpoch } : {}
    }, 3e4);
  }
  async subscribeEvents(onUpdate) {
    this.updateListeners.add(onUpdate);
    this.subscribed = true;
    await this.request("broker.subscribe", {}, 15e3);
    return async () => {
      this.updateListeners.delete(onUpdate);
      if (this.updateListeners.size === 0) {
        this.subscribed = false;
        if (this.socket && !this.socket.destroyed) {
          await this.sendRawOnSocket(this.socket, "broker.unsubscribe", {}, 5e3).catch(() => {
          });
        }
      }
    };
  }
  async setVisibility(visible, activeConversationId) {
    this.visible = visible;
    this.activeConversationId = activeConversationId;
    await this.request("broker.setVisibility", {
      visible,
      ...activeConversationId ? { activeConversationId } : {}
    }, 1e4);
  }
  async getBrokerInfo() {
    return this.request("broker.getInfo", {}, 1e4);
  }
  async probePush() {
    return this.request("broker.probePush", {}, 1e4);
  }
  async shutdownBroker(reason = "manual") {
    await this.request("broker.shutdown", { reason }, 5e3).catch(() => {
    });
  }
  async close() {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = void 0;
    this.updateListeners.clear();
    this.detachSocket(false);
  }
};

// src/mcp-server.ts
var DEFAULT_MCP_PROTOCOL_VERSION = "2025-11-25";
function jsonRpcOk(id, result) {
  return { jsonrpc: "2.0", id, result };
}
function jsonRpcError(id, code, message, data) {
  return {
    jsonrpc: "2.0",
    id,
    error: data === void 0 ? { code, message } : { code, message, data }
  };
}
function toolResult(envelope, isError = false) {
  return {
    ...isError ? { isError: true } : {},
    content: [{ type: "text", text: JSON.stringify(envelope) }]
  };
}
var McpChatServer = class {
  backend;
  directBackend;
  loadAppHtml;
  sendNotification;
  readWorkspaceContext;
  log;
  unsubscribeEvents;
  closed = false;
  constructor(options) {
    this.loadAppHtml = options.loadAppHtml;
    this.sendNotification = options.sendNotification;
    this.readWorkspaceContext = options.readWorkspaceContext;
    this.log = options.log ?? (() => {
    });
    if (options.backend) {
      this.backend = options.backend;
      if (options.backend instanceof DirectChatBackend) {
        this.directBackend = options.backend;
      }
    } else if (options.store) {
      const direct = new DirectChatBackend({
        store: options.store,
        createUserClient: options.createUserClient,
        readWorkspaceContext: options.readWorkspaceContext,
        eventCoalesceMs: options.eventCoalesceMs ?? 16,
        log: this.log
      });
      this.backend = direct;
      this.directBackend = direct;
    } else {
      throw new Error("McpChatServer requires either backend or store");
    }
  }
  get eventQueue() {
    if (!this.directBackend) {
      throw new Error("eventQueue is only directly accessible in direct backend mode");
    }
    return this.directBackend.eventQueue;
  }
  async close() {
    if (this.closed) return;
    this.closed = true;
    if (this.unsubscribeEvents) {
      const unsub = this.unsubscribeEvents;
      this.unsubscribeEvents = void 0;
      await unsub().catch(() => {
      });
    }
    await this.backend.close();
  }
  async ensureSubscribed() {
    if (this.unsubscribeEvents || this.closed) return;
    this.unsubscribeEvents = await this.backend.subscribeEvents(() => {
      if (this.closed) return;
      this.sendNotification({
        jsonrpc: "2.0",
        method: "notifications/resources/updated",
        params: { uri: EVENTS_RESOURCE_URI }
      });
    });
  }
  async handleMessage(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return jsonRpcError(null, -32600, "Invalid Request");
    }
    const msg = raw;
    if (msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
      return jsonRpcError(msg.id ?? null, -32600, "Invalid JSON-RPC 2.0 message");
    }
    if (msg.id === void 0 || msg.id === null) {
      return null;
    }
    const id = msg.id;
    const params = msg.params && typeof msg.params === "object" && !Array.isArray(msg.params) ? msg.params : {};
    try {
      switch (msg.method) {
        case "initialize": {
          const requestedVersion = typeof params.protocolVersion === "string" && params.protocolVersion.trim() ? params.protocolVersion : DEFAULT_MCP_PROTOCOL_VERSION;
          return jsonRpcOk(id, {
            protocolVersion: requestedVersion,
            capabilities: {
              tools: {},
              resources: { subscribe: true }
            },
            serverInfo: {
              name: SERVER_NAME,
              version: EXTENSION_VERSION
            }
          });
        }
        case "ping":
          return jsonRpcOk(id, {});
        case "resources/list":
          return jsonRpcOk(id, {
            resources: [
              {
                uri: UI_RESOURCE_URI,
                name: "Puresoft Chat UI",
                description: "Puresoft Chat MCP App panel",
                mimeType: UI_RESOURCE_MIME
              },
              {
                uri: EVENTS_RESOURCE_URI,
                name: "Puresoft Chat Events",
                description: "Incremental real-time Puresoft Chat event stream",
                mimeType: "application/json"
              }
            ]
          });
        case "resources/templates/list":
          return jsonRpcOk(id, { resourceTemplates: [] });
        case "resources/read": {
          const uri = typeof params.uri === "string" ? params.uri : "";
          if (uri === UI_RESOURCE_URI) {
            const html = await this.loadAppHtml();
            return jsonRpcOk(id, {
              contents: [
                {
                  uri: UI_RESOURCE_URI,
                  mimeType: UI_RESOURCE_MIME,
                  text: html,
                  _meta: {
                    ui: {
                      permissions: {
                        clipboardWrite: {}
                      }
                    }
                  }
                }
              ]
            });
          }
          if (uri === EVENTS_RESOURCE_URI) {
            const polled = await this.backend.pollEvents(0);
            return jsonRpcOk(id, {
              contents: [
                {
                  uri: EVENTS_RESOURCE_URI,
                  mimeType: "application/json",
                  text: JSON.stringify(polled)
                }
              ]
            });
          }
          return jsonRpcError(id, -32002, `Resource not found: ${uri}`);
        }
        case "resources/subscribe": {
          const uri = typeof params.uri === "string" ? params.uri : "";
          if (uri !== EVENTS_RESOURCE_URI) {
            return jsonRpcError(id, -32002, `Unsupported subscription URI: ${uri}`);
          }
          await this.ensureSubscribed();
          return jsonRpcOk(id, {});
        }
        case "resources/unsubscribe": {
          const uri = typeof params.uri === "string" ? params.uri : "";
          if (uri === EVENTS_RESOURCE_URI && this.unsubscribeEvents) {
            const unsub = this.unsubscribeEvents;
            this.unsubscribeEvents = void 0;
            await unsub().catch(() => {
            });
            await this.backend.setVisibility(false).catch(() => {
            });
          }
          return jsonRpcOk(id, {});
        }
        case "tools/list": {
          const tools = [
            ...CHAT_METHODS.map((method) => ({
              name: toMcpToolName(method),
              description: `Internal Puresoft Chat UI RPC (${method})`,
              inputSchema: { type: "object", additionalProperties: true },
              _meta: { ui: { visibility: ["app"] } }
            })),
            {
              name: POLL_EVENTS_TOOL,
              description: "Drain incremental Puresoft Chat events since cursor",
              inputSchema: {
                type: "object",
                properties: {
                  afterSeq: { type: "number", minimum: 0 },
                  epoch: { type: "string" }
                },
                additionalProperties: false
              },
              _meta: { ui: { visibility: ["app"] } }
            },
            {
              name: SET_VISIBILITY_TOOL,
              description: "Report Puresoft Chat panel visibility to local broker for background notification suppression",
              inputSchema: {
                type: "object",
                properties: {
                  visible: { type: "boolean" },
                  activeConversationId: { type: "string" }
                },
                required: ["visible"],
                additionalProperties: false
              },
              _meta: { ui: { visibility: ["app"] } }
            },
            {
              name: GET_BROKER_INFO_TOOL,
              description: "Inspect local Puresoft Chat broker status and shared instance identity",
              inputSchema: { type: "object", additionalProperties: false },
              _meta: { ui: { visibility: ["app"] } }
            },
            {
              name: PROBE_PUSH_TOOL,
              description: "Emit a benign state event on the local broker to verify end-to-end resource push delivery",
              inputSchema: { type: "object", additionalProperties: false },
              _meta: { ui: { visibility: ["app"] } }
            }
          ];
          return jsonRpcOk(id, { tools });
        }
        case "tools/call": {
          const name = typeof params.name === "string" ? params.name : "";
          const args = params.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments) ? params.arguments : {};
          if (name === POLL_EVENTS_TOOL) {
            const afterSeq = typeof args.afterSeq === "number" && Number.isSafeInteger(args.afterSeq) && args.afterSeq >= 0 ? args.afterSeq : 0;
            const epoch = typeof args.epoch === "string" ? args.epoch : void 0;
            try {
              const data = await this.backend.pollEvents(afterSeq, epoch);
              return jsonRpcOk(id, toolResult({ ok: true, data }));
            } catch (error) {
              return jsonRpcOk(id, toolResult(toErrorEnvelope(error), true));
            }
          }
          if (name === SET_VISIBILITY_TOOL) {
            const visible = Boolean(args.visible);
            const activeConversationId = typeof args.activeConversationId === "string" ? args.activeConversationId : void 0;
            try {
              await this.backend.setVisibility(visible, activeConversationId);
              return jsonRpcOk(id, toolResult({ ok: true, data: { visible } }));
            } catch (error) {
              return jsonRpcOk(id, toolResult(toErrorEnvelope(error), true));
            }
          }
          if (name === GET_BROKER_INFO_TOOL) {
            try {
              const info = await this.backend.getBrokerInfo();
              return jsonRpcOk(id, toolResult({ ok: true, data: info }));
            } catch (error) {
              return jsonRpcOk(id, toolResult(toErrorEnvelope(error), true));
            }
          }
          if (name === PROBE_PUSH_TOOL) {
            try {
              const res = await this.backend.probePush();
              return jsonRpcOk(id, toolResult({ ok: true, data: res }));
            } catch (error) {
              return jsonRpcOk(id, toolResult(toErrorEnvelope(error), true));
            }
          }
          const method = fromMcpToolName(name);
          if (!method) {
            return jsonRpcError(id, -32601, `Unknown tool: ${name}`);
          }
          if (method === "chat.getWorkspaceContext" && this.readWorkspaceContext) {
            try {
              const ctx = await this.readWorkspaceContext();
              const formatted = ctx ? [ctx.displayName, ctx.branch].filter(Boolean).join(" / ") : "";
              return jsonRpcOk(id, toolResult({ ok: true, data: formatted }));
            } catch (error) {
              return jsonRpcOk(id, toolResult(toErrorEnvelope(error), true));
            }
          }
          try {
            const result = await this.backend.invoke(method, args);
            return jsonRpcOk(id, toolResult({ ok: true, data: result === void 0 ? null : result }));
          } catch (error) {
            return jsonRpcOk(id, toolResult(toErrorEnvelope(error), true));
          }
        }
        case "prompts/list":
          return jsonRpcOk(id, { prompts: [] });
        default:
          return jsonRpcError(id, -32601, `Method not found: ${msg.method}`);
      }
    } catch (error) {
      return jsonRpcError(id, -32603, error instanceof Error ? error.message : String(error));
    }
  }
};
function toErrorEnvelope(error) {
  const err = error;
  return {
    ok: false,
    error: err instanceof Error ? err.message : String(err?.message ?? error),
    ...typeof err?.code === "string" ? { code: err.code } : {},
    ...typeof err?.retryAfterMs === "number" ? { retryAfterMs: err.retryAfterMs } : {}
  };
}
function serializeJsonRpcLine(message) {
  return JSON.stringify(message) + "\n";
}

// src/server-main.ts
var execFileAsync2 = promisify3(execFile4);
function isUnexpandedTemplate(value) {
  return !value || !value.trim() || /\$\{[^}]+\}/.test(value);
}
function parseCliArgs(argv) {
  let broker = false;
  let direct = process.env.PURESOFT_DIRECT_MODE === "1";
  let dataDir = "";
  let workspace = "";
  let serverUrl = process.env.PURESOFT_SERVER_URL?.trim() || DEFAULT_SERVER_URL;
  let idleTimeoutMs;
  const envIdle = Number(process.env.PURESOFT_BROKER_IDLE_MS);
  if (Number.isFinite(envIdle) && envIdle > 0) idleTimeoutMs = envIdle;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--broker") broker = true;
    else if (arg === "--direct") direct = true;
    else if (arg === "--data-dir" && argv[i + 1]) dataDir = argv[++i];
    else if (arg.startsWith("--data-dir=")) dataDir = arg.slice("--data-dir=".length);
    else if (arg === "--workspace" && argv[i + 1]) workspace = argv[++i];
    else if (arg.startsWith("--workspace=")) workspace = arg.slice("--workspace=".length);
    else if (arg === "--server-url" && argv[i + 1]) serverUrl = argv[++i];
    else if (arg.startsWith("--server-url=")) serverUrl = arg.slice("--server-url=".length);
    else if (arg === "--idle-timeout-ms" && argv[i + 1]) {
      const n = Number(argv[++i]);
      if (Number.isFinite(n) && n > 0) idleTimeoutMs = n;
    } else if (arg.startsWith("--idle-timeout-ms=")) {
      const n = Number(arg.slice("--idle-timeout-ms=".length));
      if (Number.isFinite(n) && n > 0) idleTimeoutMs = n;
    }
  }
  const resolvedDataDir = isUnexpandedTemplate(dataDir) ? join3(homedir(), ".codely-cli", "plugin-data", "puresoft-chat") : resolve2(dataDir);
  const resolvedWorkspace = isUnexpandedTemplate(workspace) ? void 0 : resolve2(workspace);
  return {
    broker,
    direct,
    dataDir: resolvedDataDir,
    workspace: resolvedWorkspace,
    serverUrl,
    idleTimeoutMs
  };
}
function resolveBuildIdentity() {
  const injectedHash = "505681d8f5461296".trim() ? "505681d8f5461296".trim() : "dev";
  const injectedTime = Number.isFinite(1798714644716) ? 1798714644716 : 0;
  const envVersion = process.env.PURESOFT_BROKER_BUILD_VERSION?.trim();
  const envHash = process.env.PURESOFT_BROKER_BUILD_HASH?.trim();
  const envTime = process.env.PURESOFT_BROKER_BUILD_TIME ? Number(process.env.PURESOFT_BROKER_BUILD_TIME) : NaN;
  return {
    buildVersion: envVersion || EXTENSION_VERSION,
    buildHash: envHash || injectedHash,
    buildTime: Number.isFinite(envTime) ? envTime : injectedTime
  };
}
async function readWorkspaceContext(workspacePath) {
  if (!workspacePath || !existsSync2(workspacePath)) return null;
  const displayName = basename2(workspacePath);
  let branch;
  try {
    const { stdout } = await execFileAsync2("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
      cwd: workspacePath,
      timeout: 2e3,
      windowsHide: true
    });
    const trimmed = stdout.trim();
    if (trimmed && trimmed !== "HEAD") branch = trimmed;
  } catch {
  }
  return { displayName, branch };
}
function logStderr(message) {
  process.stderr.write(`[puresoft-chat-cowork] ${message}
`);
}
async function runBrokerDaemon(args, buildIdentity) {
  const store = new SecureDataStore({
    dataDir: args.dataDir,
    defaultServerUrl: args.serverUrl,
    log: logStderr
  });
  let exiting = false;
  const broker = new LocalChatBroker({
    store,
    buildIdentity,
    idleSignedOutMs: args.idleTimeoutMs,
    idleSignedInMs: args.idleTimeoutMs,
    log: logStderr,
    onShutdown: () => {
      if (exiting) return;
      exiting = true;
      process.exit(0);
    }
  });
  try {
    await broker.start();
  } catch (error) {
    const code = error?.code;
    if (code === "EADDRINUSE") {
      process.exit(0);
    }
    throw error;
  }
  for (const sig of ["SIGINT", "SIGTERM"]) {
    process.on(sig, () => {
      if (exiting) return;
      exiting = true;
      void broker.close("signal").finally(() => process.exit(0));
    });
  }
}
async function runStdioProxy(args, buildIdentity) {
  const scriptPath = fileURLToPath(import.meta.url);
  const bundleDir = dirname2(scriptPath);
  const htmlPath = join3(bundleDir, "app.html");
  let cachedHtml;
  const loadAppHtml = async () => {
    if (cachedHtml === void 0) {
      cachedHtml = await readFile3(htmlPath, "utf8");
    }
    return cachedHtml;
  };
  const writeMessage = (payload) => {
    process.stdout.write(serializeJsonRpcLine(payload));
  };
  const brokerExecArgv = scriptPath.endsWith(".ts") ? process.execArgv.filter((arg) => arg.includes("transform-types") || arg.includes("disable-warning")) : [];
  const backend = args.direct ? new DirectChatBackend({
    store: new SecureDataStore({
      dataDir: args.dataDir,
      defaultServerUrl: args.serverUrl,
      log: logStderr
    }),
    buildIdentity,
    readWorkspaceContext: () => readWorkspaceContext(args.workspace),
    log: logStderr
  }) : new BrokerIpcClient({
    dataDir: args.dataDir,
    serverUrl: args.serverUrl,
    buildIdentity,
    brokerScriptPath: scriptPath,
    brokerExecArgv,
    brokerExtraArgs: args.idleTimeoutMs ? ["--idle-timeout-ms", String(args.idleTimeoutMs)] : [],
    log: logStderr
  });
  const server = new McpChatServer({
    backend,
    loadAppHtml,
    sendNotification: writeMessage,
    readWorkspaceContext: () => readWorkspaceContext(args.workspace),
    log: logStderr
  });
  const rl = createInterface2({ input: process.stdin, crlfDelay: Infinity });
  let pending = 0;
  let stdinClosed = false;
  let exiting = false;
  const maybeExit = async () => {
    if (exiting || !stdinClosed || pending > 0) return;
    exiting = true;
    await server.close().catch(() => {
    });
    process.stdout.write("", () => process.exit(0));
  };
  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      writeMessage({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Parse error" }
      });
      return;
    }
    pending++;
    void server.handleMessage(parsed).then((response) => {
      if (response) writeMessage(response);
    }).catch((error) => {
      logStderr("unhandled request error: " + String(error));
    }).finally(() => {
      pending--;
      void maybeExit();
    });
  });
  rl.on("close", () => {
    stdinClosed = true;
    void maybeExit();
  });
  for (const sig of ["SIGINT", "SIGTERM"]) {
    process.on(sig, () => {
      if (exiting) return;
      exiting = true;
      void server.close().finally(() => process.exit(0));
    });
  }
}
async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  const buildIdentity = resolveBuildIdentity();
  if (args.broker) {
    await runBrokerDaemon(args, buildIdentity);
  } else {
    await runStdioProxy(args, buildIdentity);
  }
}
void main().catch((error) => {
  logStderr("fatal startup error: " + String(error));
  process.exit(1);
});
export {
  parseCliArgs,
  resolveBuildIdentity
};
