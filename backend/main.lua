local json = require("json")
local fs = require("fs")
local utils = require("utils")
local logger = require("logger")
local millennium = require("millennium")

local PLUGIN_DIR = fs.parent_path(utils.get_backend_path())
local DATA_PATH = PLUGIN_DIR .. "/first_played.json"
local records = {}

local function decode_payload(payload)
  if type(payload) == "table" then
    if type(payload.payload) == "string" then
      local ok, parsed = pcall(json.decode, payload.payload)
      if ok and type(parsed) == "table" then
        return parsed
      end
    end
    return payload
  end
  if type(payload) == "string" and payload ~= "" then
    local ok, parsed = pcall(json.decode, payload)
    if ok and type(parsed) == "table" then
      return parsed
    end
  end
  return {}
end

local function load_records()
  if not fs.exists(DATA_PATH) then
    records = {}
    return
  end

  local content = utils.read_file(DATA_PATH)
  if not content or content == "" then
    records = {}
    return
  end

  local ok, parsed = pcall(json.decode, content)
  if ok and type(parsed) == "table" then
    records = parsed
  else
    logger:error("Failed to parse first_played.json, starting with empty table")
    records = {}
  end
end

local function save_records()
  local tmp_path = DATA_PATH .. ".tmp"
  local ok, encoded = pcall(json.encode, records)
  if not ok then
    logger:error("Failed to encode first_played.json")
    return false
  end

  local wrote, err = utils.write_file(tmp_path, encoded)
  if not wrote then
    logger:error("Failed to write temp file: " .. tostring(err))
    return false
  end

  if not fs.rename(tmp_path, DATA_PATH) then
    logger:error("Failed to replace first_played.json")
    return false
  end

  return true
end

function SyncFirstPlayed(payload)
  local args = decode_payload(payload)
  local app_id = tostring(args.app_id or ""):match("^%s*(.-)%s*$")
  if app_id == "" then
    return json.encode({ success = false, error = "missing_app_id" })
  end

  local candidate_ts = tonumber(args.timestamp or 0) or 0
  local source = tostring(args.source or "last_played")

  if candidate_ts > 0 then
    local existing = records[app_id]
    if not existing or not existing.timestamp or candidate_ts < existing.timestamp then
      records[app_id] = {
        timestamp = math.floor(candidate_ts),
        source = source
      }
      save_records()
    elseif existing.timestamp == math.floor(candidate_ts) and source == "achievement" and existing.source ~= "achievement" then
      records[app_id].source = "achievement"
      save_records()
    end
  end

  local entry = records[app_id]
  if not entry then
    return json.encode({ success = true, found = false })
  end

  return json.encode({ success = true, found = true, data = entry })
end

function GetFirstPlayed(payload)
  local args = decode_payload(payload)
  local app_id = tostring(args.app_id or ""):match("^%s*(.-)%s*$")
  if app_id == "" then
    return json.encode({ success = false, error = "missing_app_id" })
  end

  local entry = records[app_id]
  if not entry then
    return json.encode({ success = true, found = false })
  end

  return json.encode({ success = true, found = true, data = entry })
end

function GetStats()
  local count = 0
  local ach_count = 0
  local earliest = nil
  for _, entry in pairs(records) do
    if type(entry) == "table" and entry.timestamp then
      count = count + 1
      if entry.source == "achievement" then
        ach_count = ach_count + 1
      end
      if not earliest or entry.timestamp < earliest then
        earliest = entry.timestamp
      end
    end
  end
  return json.encode({
    success = true,
    count = count,
    achievementCount = ach_count,
    earliest = earliest
  })
end

function ClearRecords()
  records = {}
  save_records()
  return json.encode({ success = true })
end

local function on_load()
  load_records()
  millennium.ready()
  logger:info("First Played backend loaded")
end

local function on_frontend_loaded()
  logger:info("First Played frontend loaded")
end

local function on_unload()
  save_records()
end

return {
  on_load = on_load,
  on_frontend_loaded = on_frontend_loaded,
  on_unload = on_unload
}
