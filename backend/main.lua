local json = require("json")
local fs = require("fs")
local utils = require("utils")
local logger = require("logger")
local millennium = require("millennium")

local PLUGIN_DIR = fs.parent_path(utils.get_backend_path())
local DATA_PATH = PLUGIN_DIR .. "/first_played.json"
local records = {}
local stats_files_by_app = {}
local stats_index_built = false

-- Minimal pure-Lua binary Valve KeyValues parser (LuaJIT / Lua 5.1 compatible)
-- Extracts the earliest Unix timestamp from any "AchievementTimes" table.
local function read_u32_le(data, pos)
	local b1, b2, b3, b4 = data:byte(pos, pos + 3)
	if not b4 then
		return nil
	end
	return b1 + b2 * 256 + b3 * 65536 + b4 * 16777216
end

local function parse_vdf_earliest_ach(data, pos, in_ach_times, earliest, depth)
	if depth > 16 then
		return pos, earliest
	end
	local len = #data
	while pos <= len do
		local t = data:byte(pos)
		pos = pos + 1
		if t == 8 then
			return pos, earliest
		end

		local nul = data:find("\0", pos, true)
		if not nul then
			return pos, earliest
		end
		local key = data:sub(pos, nul - 1)
		pos = nul + 1

		if t == 0 then
			local child_in = in_ach_times or (key == "AchievementTimes")
			pos, earliest = parse_vdf_earliest_ach(data, pos, child_in, earliest, depth + 1)
		elseif t == 1 then
			local vnul = data:find("\0", pos, true)
			if not vnul then
				return pos, earliest
			end
			pos = vnul + 1
		elseif t == 2 then
			local val = read_u32_le(data, pos)
			if not val then
				return pos, earliest
			end
			pos = pos + 4
			if in_ach_times and val > 1000000000 and val < 2147483647 then
				if not earliest or val < earliest then
					earliest = val
				end
			end
		elseif t == 3 then
			pos = pos + 4
		elseif t == 7 then
			pos = pos + 8
		else
			return len + 1, earliest
		end
	end
	return pos, earliest
end

local function read_binary_file(path)
	local f = io.open(path, "rb")
	if not f then
		return nil
	end
	local data = f:read("*a")
	f:close()
	return data
end

local function build_stats_index()
	stats_files_by_app = {}
	stats_index_built = true

	local ok, steam_root = pcall(millennium.steam_path)
	if not ok or not steam_root or steam_root == "" then
		return
	end

	local stats_dir = steam_root .. "/appcache/stats"
	if not fs.exists(stats_dir) then
		return
	end

	local ok_list, entries = pcall(fs.list, stats_dir)
	if not ok_list or type(entries) ~= "table" then
		return
	end

	for _, entry in ipairs(entries) do
		local raw_name = type(entry) == "table" and entry.name or tostring(entry)
		local name = raw_name:match("([^/\\]+)$") or raw_name
		local app_id = name:match("^UserGameStats_%d+_(%d+)%.bin$")
		if app_id then
			local list = stats_files_by_app[app_id]
			if not list then
				list = {}
				stats_files_by_app[app_id] = list
			end
			list[#list + 1] = stats_dir .. "/" .. name
		end
	end
end

local function find_earliest_local_achievement(app_id)
	if not stats_index_built then
		build_stats_index()
	end

	local files = stats_files_by_app[tostring(app_id)]
	if not files then
		return nil
	end

	local earliest = nil
	for _, full in ipairs(files) do
		local raw = read_binary_file(full)
		if raw and #raw > 0 then
			local _, ts = parse_vdf_earliest_ach(raw, 1, false, nil, 0)
			if ts and (not earliest or ts < earliest) then
				earliest = ts
			end
		end
	end

	return earliest
end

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
	local local_ach_ts = find_earliest_local_achievement(app_id)

	local best_ach_ts = local_ach_ts
	if source == "achievement" and candidate_ts > 0 then
		local floored = math.floor(candidate_ts)
		if not best_ach_ts or floored < best_ach_ts then
			best_ach_ts = floored
		end
	end

	local existing = records[app_id]
	if best_ach_ts then
		if
			not existing
			or existing.source ~= "achievement"
			or not existing.timestamp
			or best_ach_ts < existing.timestamp
		then
			records[app_id] = {
				timestamp = math.floor(best_ach_ts),
				source = "achievement",
			}
			save_records()
		end
	elseif candidate_ts > 0 then
		local floored = math.floor(candidate_ts)
		if
			not existing
			or not existing.timestamp
			or (existing.source ~= "achievement" and floored < existing.timestamp)
		then
			records[app_id] = {
				timestamp = floored,
				source = source,
			}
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
	if not entry or entry.source ~= "achievement" then
		local local_ach_ts = find_earliest_local_achievement(app_id)
		if local_ach_ts then
			records[app_id] = {
				timestamp = math.floor(local_ach_ts),
				source = "achievement",
			}
			save_records()
			entry = records[app_id]
		end
	end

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
		earliest = earliest,
	})
end

function ClearRecords()
	records = {}
	save_records()
	return json.encode({ success = true })
end

local function on_load()
	load_records()
	build_stats_index()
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
	on_unload = on_unload,
}
