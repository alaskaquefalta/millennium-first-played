local json = require("json")
local fs = require("fs")
local utils = require("utils")
local logger = require("logger")
local millennium = require("millennium")

local DATA_PATH = fs.parent_path(utils.get_backend_path()) .. "/first_played.json"
local records = {}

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
    logger:error("Failed to parse first_played.json, starting fresh")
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

function GetFirstPlayed(app_id)
  if type(app_id) == "table" then
    app_id = app_id.app_id
  end
  app_id = tostring(app_id or "")
  if app_id == "" then
    return json.encode({ success = false, error = "missing app_id" })
  end

  local entry = records[app_id]
  if not entry then
    return json.encode({ success = true, found = false })
  end

  return json.encode({ success = true, found = true, data = entry })
end

function RecordFirstPlayed(app_id, source, timestamp)
  if type(app_id) == "table" then
    timestamp = app_id.timestamp
    source = app_id.source
    app_id = app_id.app_id
  end
  app_id = tostring(app_id or "")
  if app_id == "" then
    return json.encode({ success = false, error = "missing app_id" })
  end

  local candidate_ts = tonumber(timestamp or 0) or 0
  source = tostring(source or "last_played")
  if candidate_ts <= 0 then
    candidate_ts = os.time()
    source = "first_seen"
  end

  local existing = records[app_id]
  if not existing or (existing.timestamp and candidate_ts < existing.timestamp) then
    records[app_id] = {
      timestamp = math.floor(candidate_ts),
      source = source
    }
    save_records()
  end

  return json.encode({ success = true, data = records[app_id] })
end

function GetStats()
  local count = 0
  local earliest = nil
  for _, entry in pairs(records) do
    count = count + 1
    if entry.timestamp and (not earliest or entry.timestamp < earliest) then
      earliest = entry.timestamp
    end
  end
  return json.encode({ success = true, count = count, earliest = earliest })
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
