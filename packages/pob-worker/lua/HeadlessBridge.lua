-- PoB2 Headless NDJSON Bridge
-- 在标准 LuaJIT 2.1 下运行，自动展开 PoB2 源码中少数 PoB-LuaJIT 扩展语法:
-- 1) 复合赋值: +=, -=, *=, /=, %=, ..=
-- 2) 可选链: expr?.field, expr?.[key]

local orig_loadfile = loadfile

local function scan_long_bracket(src, start_pos, n)
  if src:sub(start_pos, start_pos) ~= "[" then return nil end
  local eq_start, eq_end = src:find("^%[=*%[", start_pos)
  if not eq_start then return nil end
  local eq_len = eq_end - eq_start - 1
  local close_pat = "%]" .. string.rep("=", eq_len) .. "%]"
  local _, c_end = src:find(close_pat, eq_end + 1)
  if not c_end then return n + 1 end
  return c_end + 1
end

-- 将表达式末尾提取为左侧目标（支持 a.b[c] 等链式访问）
local function split_trailing_expr(buf_str)
  local len = #buf_str
  local pos = len
  while pos >= 1 and buf_str:sub(pos, pos):match("[ \t]") do
    pos = pos - 1
  end
  local expr_end = pos
  local bracket = 0
  local paren = 0
  while pos >= 1 do
    local c = buf_str:sub(pos, pos)
    if c == "]" then
      bracket = bracket + 1
      pos = pos - 1
    elseif c == "[" then
      if bracket > 0 then
        bracket = bracket - 1
        pos = pos - 1
      else
        break
      end
    elseif c == ")" then
      paren = paren + 1
      pos = pos - 1
    elseif c == "(" then
      if paren > 0 then
        paren = paren - 1
        pos = pos - 1
      else
        break
      end
    elseif bracket > 0 or paren > 0 then
      pos = pos - 1
    elseif c:match("[%w_%.]") then
      pos = pos - 1
    else
      break
    end
  end
  local prefix = buf_str:sub(1, pos)
  local target = buf_str:sub(pos + 1, expr_end)
  return prefix, target
end

local function preprocess_pob_lua(src)
  local has_compound = src:find("+=", 1, true)
    or src:find("-=", 1, true)
    or src:find("*=", 1, true)
    or src:find("/=", 1, true)
    or src:find("..=", 1, true)
    or src:find("%=", 1, true)
  local has_optchain = src:find("?.", 1, true)
  local has_lambda = src:find("->", 1, true)

  if not has_compound and not has_optchain and not has_lambda then
    return src
  end

  local out = {}
  local i = 1
  local n = #src

  local function peek(offset)
    return src:sub(i + (offset or 0), i + (offset or 0))
  end

  while i <= n do
    local ch = src:sub(i, i)

    -- 注释
    if ch == "-" and peek(1) == "-" then
      local lb_end = scan_long_bracket(src, i + 2, n)
      if lb_end then
        table.insert(out, src:sub(i, lb_end - 1))
        i = lb_end
      else
        local nl = src:find("\n", i, true) or (n + 1)
        table.insert(out, src:sub(i, nl - 1))
        i = nl
      end
    -- 字符串 "..." 或 '...'
    elseif ch == '"' or ch == "'" then
      local q = ch
      local j = i + 1
      while j <= n do
        local c = src:sub(j, j)
        if c == "\\" then
          j = j + 2
        elseif c == q then
          j = j + 1
          break
        else
          j = j + 1
        end
      end
      table.insert(out, src:sub(i, j - 1))
      i = j
    -- 长字符串 [[...]]
    elseif ch == "[" and (peek(1) == "[" or peek(1) == "=") then
      local lb_end = scan_long_bracket(src, i, n)
      if lb_end then
        table.insert(out, src:sub(i, lb_end - 1))
        i = lb_end
      else
        table.insert(out, ch)
        i = i + 1
      end
    -- 可选链 ?. 或 ?.[...]
    elseif has_optchain and ch == "?" and peek(1) == "." then
      local buf_str = table.concat(out)
      local prefix, base_expr = split_trailing_expr(buf_str)
      if base_expr ~= "" then
        out = { prefix }
        if peek(2) == "[" then
          -- 找到匹配的 ]
          local j = i + 3
          local depth = 1
          while j <= n and depth > 0 do
            local c = src:sub(j, j)
            if c == "[" then depth = depth + 1
            elseif c == "]" then depth = depth - 1 end
            j = j + 1
          end
          local key_expr = src:sub(i + 3, j - 2)
          table.insert(out, string.format("((function(_t) if _t ~= nil then return _t[%s] end end)(%s))", key_expr, base_expr))
          i = j
        else
          -- 读取 ?.ident
          local _, id_end, ident = src:find("^([%a_][%w_]*)", i + 2)
          if ident then
            table.insert(out, string.format("((function(_t) if _t ~= nil then return _t.%s end end)(%s))", ident, base_expr))
            i = id_end + 1
          else
            table.insert(out, ch)
            i = i + 1
          end
        end
      else
        table.insert(out, ch)
        i = i + 1
      end
    -- Pluto lambda: |args| -> expr
    elseif has_lambda and ch == "|" then
      local _, pipe_end, params, after_arrow_pos = src:find("^([^|\n]*)|%s*%->()", i + 1)
      if pipe_end then
        local j = after_arrow_pos
        while j <= n and src:sub(j, j):match("[ \t]") do
          j = j + 1
        end
        local body_start = j
        local p_depth, b_depth, k_depth = 0, 0, 0
        while j <= n do
          local rc = src:sub(j, j)
          if rc == "\n" or rc == "\r" then
            break
          elseif rc == '"' or rc == "'" then
            local q = rc
            j = j + 1
            while j <= n do
              local sc = src:sub(j, j)
              if sc == "\\" then j = j + 2
              elseif sc == q then j = j + 1; break
              else j = j + 1 end
            end
          elseif rc == "(" then p_depth = p_depth + 1; j = j + 1
          elseif rc == ")" then
            if p_depth == 0 then break end
            p_depth = p_depth - 1; j = j + 1
          elseif rc == "{" then b_depth = b_depth + 1; j = j + 1
          elseif rc == "}" then
            if b_depth == 0 then break end
            b_depth = b_depth - 1; j = j + 1
          elseif rc == "[" then k_depth = k_depth + 1; j = j + 1
          elseif rc == "]" then k_depth = k_depth - 1; j = j + 1
          elseif p_depth == 0 and b_depth == 0 and k_depth == 0 and (rc == "," or rc == ";") then
            break
          else
            j = j + 1
          end
        end
        local body = src:sub(body_start, j - 1):gsub("%s+$", "")
        table.insert(out, string.format("function(%s) return %s end", params, body))
        i = j
      else
        table.insert(out, ch)
        i = i + 1
      end
    else
      -- 检查复合赋值
      local op, op_len
      if has_compound then
        local two = src:sub(i, i + 1)
        local three = src:sub(i, i + 2)
        if three == "..=" then
          op, op_len = "..", 3
        elseif two == "+=" or two == "-=" or two == "*=" or two == "/=" or two == "%=" then
          op, op_len = two:sub(1, 1), 2
        end
      end

      if op then
        local buf_str = table.concat(out)
        local prefix, lhs_part = split_trailing_expr(buf_str)
        if lhs_part ~= "" then
          out = { prefix }
          local j = i + op_len
          while j <= n and src:sub(j, j):match("[ \t]") do
            j = j + 1
          end
          local rhs_start = j
          local paren_depth = 0
          local brace_depth = 0
          local bracket_depth = 0
          while j <= n do
            local rc = src:sub(j, j)
            if rc == "\n" or rc == "\r" then
              break
            elseif rc == '"' or rc == "'" then
              local q = rc
              j = j + 1
              while j <= n do
                local sc = src:sub(j, j)
                if sc == "\\" then j = j + 2
                elseif sc == q then j = j + 1; break
                else j = j + 1 end
              end
            elseif rc == "(" then paren_depth = paren_depth + 1; j = j + 1
            elseif rc == ")" then paren_depth = paren_depth - 1; j = j + 1
            elseif rc == "{" then brace_depth = brace_depth + 1; j = j + 1
            elseif rc == "}" then brace_depth = brace_depth - 1; j = j + 1
            elseif rc == "[" then bracket_depth = bracket_depth + 1; j = j + 1
            elseif rc == "]" then bracket_depth = bracket_depth - 1; j = j + 1
            elseif paren_depth == 0 and brace_depth == 0 and bracket_depth == 0 then
              if rc == ";" then
                break
              end
              local rest = src:sub(j)
              if rest:match("^elseif%f[%W]") or rest:match("^else%f[%W]") or rest:match("^end%f[%W]") or rest:match("^%-%-") then
                break
              end
              j = j + 1
            else
              j = j + 1
            end
          end

          local rhs_part = src:sub(rhs_start, j - 1):gsub("%s+$", "")
          table.insert(out, string.format("%s = %s %s (%s) ", lhs_part, lhs_part, op, rhs_part))
          i = j
        else
          table.insert(out, ch)
          i = i + 1
        end
      else
        table.insert(out, ch)
        i = i + 1
      end
    end
  end

  return table.concat(out)
end

-- 将裸 `continue` 关键字展开为 LuaJIT 原生 `goto __pob_cont_N__` + 循环尾 `::__pob_cont_N__::`
local function rewrite_bare_continue(src)
  if not src:find("continue", 1, true) then
    return src
  end

  local out = {}
  local i = 1
  local n = #src
  local stack = {}
  local loop_seq = 0
  local expect_loop_do = false
  local prev_word = ""
  local prev_nonspace = ""

  local function current_loop()
    for idx = #stack, 1, -1 do
      if stack[idx].is_loop then
        return stack[idx]
      end
    end
    return nil
  end

  while i <= n do
    local ch = src:sub(i, i)
    local next_ch = src:sub(i + 1, i + 1)

    if ch == "-" and next_ch == "-" then
      local lb_end = scan_long_bracket(src, i + 2, n)
      if lb_end then
        table.insert(out, src:sub(i, lb_end - 1))
        i = lb_end
      else
        local nl = src:find("\n", i, true) or (n + 1)
        table.insert(out, src:sub(i, nl - 1))
        i = nl
      end
    elseif ch == '"' or ch == "'" then
      local q = ch
      local j = i + 1
      while j <= n do
        local c = src:sub(j, j)
        if c == "\\" then j = j + 2
        elseif c == q then j = j + 1; break
        else j = j + 1 end
      end
      table.insert(out, src:sub(i, j - 1))
      prev_word = ""
      prev_nonspace = q
      i = j
    elseif ch == "[" and (next_ch == "[" or next_ch == "=") then
      local lb_end = scan_long_bracket(src, i, n)
      if lb_end then
        table.insert(out, src:sub(i, lb_end - 1))
        prev_word = ""
        prev_nonspace = "]"
        i = lb_end
      else
        table.insert(out, ch)
        prev_nonspace = ch
        i = i + 1
      end
    elseif ch == ":" and next_ch == ":" then
      table.insert(out, "::")
      prev_word = ""
      prev_nonspace = "::"
      i = i + 2
    elseif ch:match("[%a_]") then
      local _, w_end, word = src:find("^([%a_][%w_]*)", i)
      local is_member = (prev_nonspace == "." or prev_nonspace == ":")
      local after_char = src:sub(w_end + 1, w_end + 1)
      local is_label_def = (prev_nonspace == "::" and src:sub(w_end + 1, w_end + 2) == "::")

      if not is_member and not is_label_def then
        if word == "for" or word == "while" then
          loop_seq = loop_seq + 1
          table.insert(stack, { is_loop = true, id = loop_seq, used = false })
          expect_loop_do = true
          table.insert(out, word)
        elseif word == "repeat" then
          loop_seq = loop_seq + 1
          table.insert(stack, { is_loop = true, id = loop_seq, used = false })
          table.insert(out, word)
        elseif word == "do" then
          if expect_loop_do then
            expect_loop_do = false
          else
            table.insert(stack, { is_loop = false })
          end
          table.insert(out, word)
        elseif word == "if" or word == "function" then
          table.insert(stack, { is_loop = false })
          table.insert(out, word)
        elseif word == "end" or word == "until" then
          local top = table.remove(stack)
          if top and top.is_loop and top.used then
            table.insert(out, string.format(" ::__pob_cont_%d__:: ", top.id))
          end
          table.insert(out, word)
        elseif word == "continue" and prev_word ~= "goto" and not after_char:match("[%w_]") then
          local lp = current_loop()
          if lp then
            lp.used = true
            table.insert(out, string.format("goto __pob_cont_%d__", lp.id))
          else
            table.insert(out, word)
          end
        else
          table.insert(out, word)
        end
      else
        table.insert(out, word)
      end

      prev_word = word
      prev_nonspace = word:sub(-1)
      i = w_end + 1
    else
      table.insert(out, ch)
      if not ch:match("%s") then
        prev_word = ""
        prev_nonspace = ch
      end
      i = i + 1
    end
  end

  return table.concat(out)
end

function loadfile(filename, mode, env)
  if type(filename) ~= "string" then
    return orig_loadfile(filename, mode, env)
  end
  local f, err = io.open(filename, "rb")
  if not f then
    return nil, err
  end
  local content = f:read("*a")
  f:close()
  if content:sub(1, 2) == "#@" then
    local nl = content:find("\n")
    if nl then
      content = "--" .. content:sub(1, nl - 1) .. content:sub(nl)
    end
  end
  content = preprocess_pob_lua(content)
  content = rewrite_bare_continue(content)
  local fn, lerr = loadstring(content, "@" .. filename)
  if not fn then
    return nil, lerr
  end
  if env then
    setfenv(fn, env)
  end
  return fn
end

function dofile(filename)
  local fn, err = loadfile(filename)
  if not fn then
    error(err, 2)
  end
  return fn()
end

-- 让 require() 加载的纯 Lua 模块同样经过 loadfile 语法预处理
local orig_lua_loader = package.loaders[2]
package.loaders[2] = function(modname)
  local search_path = package.searchpath and package.searchpath(modname, package.path)
  if not search_path then
    local rel = modname:gsub("%.", "/")
    for pattern in package.path:gmatch("[^;]+") do
      local candidate = pattern:gsub("%?", rel)
      local f = io.open(candidate, "rb")
      if f then
        f:close()
        search_path = candidate
        break
      end
    end
  end
  if search_path then
    local fn, err = loadfile(search_path)
    if fn then return fn end
    return "\n\t" .. tostring(err)
  end
  return orig_lua_loader(modname)
end

-- 将初始化期 print 全部转到 stderr，避免污染 stdout NDJSON 通道
print = function(...)
  local parts = {}
  local count = select("#", ...)
  for k = 1, count do
    parts[k] = tostring(select(k, ...))
  end
  io.stderr:write(table.concat(parts, "\t") .. "\n")
  io.stderr:flush()
end

dofile("HeadlessWrapper.lua")

if __mainObject__ and __mainObject__.promptMsg then
  io.stderr:write("PoB2 init failed: " .. tostring(__mainObject__.promptMsg) .. "\n")
  os.exit(1)
end

local dkjson = require("dkjson")

local function send_json(tbl)
  io.stdout:write(dkjson.encode(tbl) .. "\n")
  io.stdout:flush()
end

local function num(v)
  if type(v) == "number" and v == v and v ~= math.huge and v ~= -math.huge then
    return v
  end
  return 0
end

local function extract_calc_result()
  local out = (build and build.calcsTab and build.calcsTab.mainOutput) or {}
  local mainSkillName = ""
  if build and build.calcsTab and build.calcsTab.mainEnv and build.calcsTab.mainEnv.player and build.calcsTab.mainEnv.player.mainSkill and build.calcsTab.mainEnv.player.mainSkill.activeEffect and build.calcsTab.mainEnv.player.mainSkill.activeEffect.grantedEffect then
    mainSkillName = build.calcsTab.mainEnv.player.mainSkill.activeEffect.grantedEffect.name or ""
  end

  local className = (build and build.spec and build.spec.curClassName) or ""
  local ascendancyName = (build and build.spec and build.spec.curAscendClassName) or ""
  local level = (build and build.characterLevel) or 1

  return {
    buildInfo = {
      className = className,
      ascendancyName = ascendancyName,
      level = level,
      mainSkillName = mainSkillName,
    },
    offence = {
      totalDps = num(out.TotalDPS),
      combinedDps = num(out.CombinedDPS),
      hitAverage = num(out.AverageDamage or out.AverageHit),
      critChance = num(out.CritChance),
      critMultiplier = num(out.CritMultiplier),
      speed = num(out.Speed),
      hitChance = num(out.HitChance),
      igniteDps = num(out.IgniteDPS),
      bleedDps = num(out.BleedDPS),
      poisonDps = num(out.PoisonDPS),
      totalDotDps = num(out.TotalDot or out.TotalDotInstance),
    },
    defence = {
      life = num(out.Life),
      energyShield = num(out.EnergyShield),
      mana = num(out.Mana),
      spiritTotal = num(out.Spirit),
      spiritReserved = num(out.SpiritReserved),
      armour = num(out.Armour),
      evasion = num(out.Evasion),
      fireRes = num(out.FireResist),
      coldRes = num(out.ColdResist),
      lightningRes = num(out.LightningResist),
      chaosRes = num(out.ChaosResist),
      effectiveHitPool = num(out.TotalEHP),
    },
  }
end

local function json_array(tbl)
  setmetatable(tbl, { __jsontype = "array" })
  return tbl
end

local function extract_build_state()
  local spec = build and build.spec
  local nodes = json_array({})
  local ws1 = json_array({})
  local ws2 = json_array({})

  if spec and spec.allocNodes then
    for id, node in pairs(spec.allocNodes) do
      if type(id) == "number" and node.type ~= "ClassStart" and node.type ~= "AscendClassStart" then
        table.insert(nodes, id)
        local mode = (spec.nodes[id] and spec.nodes[id].allocMode) or 0
        if mode == 1 then
          table.insert(ws1, id)
        elseif mode == 2 then
          table.insert(ws2, id)
        end
      end
    end
    table.sort(nodes)
    table.sort(ws1)
    table.sort(ws2)
  end

  local skills = json_array({})
  if build and build.skillsTab and build.skillsTab.socketGroupList then
    for gIdx, group in ipairs(build.skillsTab.socketGroupList) do
      -- 跳过由装备/天赋自动赋予的不可编辑技能（source 非空）或保留标记
      if not group.source then
        local gems = json_array({})
        if group.gemList then
          for kIdx, gem in ipairs(group.gemList) do
            local isSup = false
            if gem.gemData and gem.gemData.grantedEffect and gem.gemData.grantedEffect.support then
              isSup = true
            end
            table.insert(gems, {
              index = kIdx,
              nameSpec = gem.nameSpec or (gem.gemData and gem.gemData.name) or "",
              gemId = gem.gemId or (gem.gemData and gem.gemData.id) or "",
              level = tonumber(gem.level) or 1,
              quality = tonumber(gem.quality) or 0,
              enabled = gem.enabled ~= false,
              isSupport = isSup,
            })
          end
        end
        table.insert(skills, {
          index = gIdx,
          enabled = group.enabled ~= false,
          label = group.label or "",
          mainActiveSkill = tonumber(group.mainActiveSkill) or 1,
          slot = group.slot,
          gems = gems,
        })
      end
    end
  end

  local items = json_array({})
  if build and build.itemsTab and build.itemsTab.orderedSlots then
    local modDB = build.calcsTab and build.calcsTab.mainEnv and build.calcsTab.mainEnv.modDB
    local hasThirdRing = modDB and modDB:Flag(nil, "AdditionalRingSlot") or false
    for _, slot in ipairs(build.itemsTab.orderedSlots) do
      if not slot.nodeId and slot.slotName and not slot.slotName:find("Socket", 1, true) then
        local itemId = tonumber(slot.selItemId) or 0
        local isLimbSlot = slot.slotName:match("^Arm ") or slot.slotName:match("^Leg ")
        local includeSlot = true
        if isLimbSlot and itemId == 0 then
          includeSlot = false
        elseif slot.slotName == "Ring 3" and itemId == 0 and not hasThirdRing then
          includeSlot = false
        end
        if includeSlot then
          local item = itemId > 0 and build.itemsTab.items[itemId] or nil
          local socketCount = (item and tonumber(item.itemSocketCount)) or 0
          local baseSocketLimit = (item and item.base and tonumber(item.base.socketLimit)) or 0
          local standardSocketLimit = (baseSocketLimit == 4 and 2) or (baseSocketLimit == 3 and 1) or 0
          local maxSocketLimit = math.max(socketCount, baseSocketLimit)
          local runeNames = json_array({})
          if item and socketCount > 0 then
            for i = 1, socketCount do
              local r = item.runes and item.runes[i]
              if r and r ~= "None" then
                table.insert(runeNames, r)
              else
                table.insert(runeNames, "")
              end
            end
          end
          local augmentBaseType = ""
          local augmentSpecificType = ""
          if item and item.GetSocketedAugmentTypes then
            local bt, st = item:GetSocketedAugmentTypes()
            augmentBaseType = bt or ""
            augmentSpecificType = st or ""
          end
          local augmentSoulCoreTypes = json_array({})
          if item and item.socketedSoulCoreTypes then
            for scType, _ in pairs(item.socketedSoulCoreTypes) do
              table.insert(augmentSoulCoreTypes, scType)
            end
            table.sort(augmentSoulCoreTypes)
          end
          local augmentRestrict = ""
          if item and item.baseModList then
            if item.baseModList:Flag(nil, "SocketedSoulCoresOnly") then
              augmentRestrict = "SoulCore"
            elseif item.baseModList:Flag(nil, "SocketedRunesOnly") then
              augmentRestrict = "Rune"
            end
          end
          table.insert(items, {
            slotName = slot.slotName,
            id = itemId,
            name = item and (item.title or item.name) or "",
            baseName = item and item.baseName or "",
            rarity = item and item.rarity or "",
            raw = item and item.raw or "",
            socketCount = socketCount,
            standardSocketLimit = standardSocketLimit,
            maxSocketLimit = maxSocketLimit,
            runeNames = runeNames,
            augmentBaseType = augmentBaseType,
            augmentSpecificType = augmentSpecificType,
            augmentSoulCoreTypes = augmentSoulCoreTypes,
            augmentRestrict = augmentRestrict,
          })
        end
      end
    end
  end

  local jewels = json_array({})
  if build and build.itemsTab and build.itemsTab.sockets and spec and spec.allocNodes then
    local socketIds = {}
    for nodeId, slot in pairs(build.itemsTab.sockets) do
      if type(nodeId) == "number" and spec.allocNodes[nodeId] and not slot.inactive then
        table.insert(socketIds, nodeId)
      end
    end
    table.sort(socketIds)
    for _, nodeId in ipairs(socketIds) do
      local slot = build.itemsTab.sockets[nodeId]
      local itemId = tonumber(slot.selItemId) or 0
      local item = itemId > 0 and build.itemsTab.items[itemId] or nil
      table.insert(jewels, {
        nodeId = nodeId,
        itemId = itemId,
        name = item and (item.title or item.name) or "",
        baseName = item and item.baseName or "",
        rarity = item and item.rarity or "",
        raw = item and item.raw or "",
        mods = json_array({}),
      })
    end
  end

  return {
    className = (spec and spec.curClassName) or "",
    ascendClassName = (spec and spec.curAscendClassName) or "None",
    level = (build and build.characterLevel) or 1,
    mainSocketGroup = (build and tonumber(build.mainSocketGroup)) or 1,
    tree = {
      nodes = nodes,
      weaponSet1Nodes = ws1,
      weaponSet2Nodes = ws2,
    },
    skills = skills,
    items = items,
    jewels = jewels,
  }
end

local function apply_mutations(mut)
  if not mut then return end

  if mut.className or mut.ascendClassName then
    local spec = build.spec
    local targetClass = mut.className or spec.curClassName
    local classId = spec.tree.classNameMap[targetClass]
    if classId ~= nil and classId ~= spec.curClassId then
      spec:SelectClass(classId)
    end
    local targetAsc = mut.ascendClassName
    if targetAsc == "None" or targetAsc == "" then
      spec:SelectAscendClass(0)
    elseif targetAsc and spec.tree.ascendNameMap[targetAsc] then
      local ascInfo = spec.tree.ascendNameMap[targetAsc]
      if ascInfo.classId == spec.curClassId then
        spec:SelectAscendClass(ascInfo.ascendClassId)
      end
    end
    spec:BuildAllDependsAndPaths()
    if build.itemsTab and build.itemsTab.UpdateSockets then
      build.itemsTab:UpdateSockets()
    end
  end

  if mut.level ~= nil then
    build.characterLevel = tonumber(mut.level) or build.characterLevel
    build.characterLevelAutoMode = false
    if build.controls and build.controls.characterLevel then
      build.controls.characterLevel:SetText(tostring(build.characterLevel), false)
    end
  end

  if mut.mainSocketGroup ~= nil then
    build.mainSocketGroup = tonumber(mut.mainSocketGroup) or build.mainSocketGroup
  end

  if mut.tree and mut.tree.nodes then
    local spec = build.spec
    spec:ResetNodes()
    local wsMap = {}
    if mut.tree.weaponSet1Nodes then
      for _, id in ipairs(mut.tree.weaponSet1Nodes) do wsMap[tonumber(id)] = 1 end
    end
    if mut.tree.weaponSet2Nodes then
      for _, id in ipairs(mut.tree.weaponSet2Nodes) do wsMap[tonumber(id)] = 2 end
    end
    for _, rawId in ipairs(mut.tree.nodes) do
      local id = tonumber(rawId)
      local node = id and spec.nodes[id]
      if node and node.type ~= "ClassStart" and node.type ~= "AscendClassStart" then
        node.alloc = true
        node.allocMode = wsMap[id] or 0
        spec.allocNodes[id] = node
      end
    end
    spec:BuildAllDependsAndPaths()
    if build.itemsTab and build.itemsTab.UpdateSockets then
      build.itemsTab:UpdateSockets()
    end
  end

  if mut.toggleGroup then
    local g = build.skillsTab.socketGroupList[mut.toggleGroup.groupIndex]
    if g then
      g.enabled = mut.toggleGroup.enabled
      build.skillsTab:ProcessSocketGroup(g)
    end
  end

  if mut.toggleGem then
    local g = build.skillsTab.socketGroupList[mut.toggleGem.groupIndex]
    local gem = g and g.gemList and g.gemList[mut.toggleGem.gemIndex]
    if gem then
      gem.enabled = mut.toggleGem.enabled
      build.skillsTab:ProcessSocketGroup(g)
    end
  end

  if mut.updateGem then
    local g = build.skillsTab.socketGroupList[mut.updateGem.groupIndex]
    local gem = g and g.gemList and g.gemList[mut.updateGem.gemIndex]
    if gem then
      if mut.updateGem.level ~= nil then gem.level = tonumber(mut.updateGem.level) or gem.level end
      if mut.updateGem.quality ~= nil then gem.quality = tonumber(mut.updateGem.quality) or gem.quality end
      build.skillsTab:ProcessSocketGroup(g)
    end
  end

  if mut.addGem then
    local g = build.skillsTab.socketGroupList[mut.addGem.groupIndex]
    if g then
      g.gemList = g.gemList or {}
      table.insert(g.gemList, {
        nameSpec = mut.addGem.nameSpec,
        level = tonumber(mut.addGem.level) or 20,
        quality = tonumber(mut.addGem.quality) or 0,
        enabled = true,
      })
      build.skillsTab:ProcessSocketGroup(g)
    end
  end

  if mut.removeGem then
    local g = build.skillsTab.socketGroupList[mut.removeGem.groupIndex]
    if g and g.gemList and g.gemList[mut.removeGem.gemIndex] then
      table.remove(g.gemList, mut.removeGem.gemIndex)
      build.skillsTab:ProcessSocketGroup(g)
    end
  end

  if mut.addSkillGroup and mut.addSkillGroup.gemNameSpec then
    local newGroup = {
      label = mut.addSkillGroup.label or "",
      enabled = true,
      mainActiveSkill = 1,
      gemList = {
        {
          nameSpec = mut.addSkillGroup.gemNameSpec,
          level = 20,
          quality = 0,
          enabled = true,
        },
      },
    }
    table.insert(build.skillsTab.socketGroupList, newGroup)
    build.skillsTab:ProcessSocketGroup(newGroup)
    build.mainSocketGroup = #build.skillsTab.socketGroupList
  end

  if mut.equipItem and mut.equipItem.rawText then
    local item = new("Item"):Item(mut.equipItem.rawText)
    build.itemsTab:AddItem(item, true)
    local slotName = mut.equipItem.slotName or item:GetPrimarySlot()
    if slotName and build.itemsTab.slots[slotName] then
      build.itemsTab.slots[slotName]:SetSelItemId(item.id)
      build.itemsTab:PopulateSlots()
    end
  end

  if mut.clearSlot then
    local slot = build.itemsTab.slots[mut.clearSlot]
    if slot then
      slot:SetSelItemId(0)
      build.itemsTab:PopulateSlots()
    end
  end

  if mut.updateItemRunes and mut.updateItemRunes.slotName then
    local slot = build.itemsTab.slots[mut.updateItemRunes.slotName]
    local itemId = slot and tonumber(slot.selItemId) or 0
    local item = itemId > 0 and build.itemsTab.items[itemId] or nil
    if item then
      local baseLimit = (item.base and tonumber(item.base.socketLimit)) or 0
      local hardMax = math.max(tonumber(item.itemSocketCount) or 0, baseLimit)
      if mut.updateItemRunes.socketCount ~= nil then
        local targetCount = math.max(0, math.min(hardMax, math.floor(tonumber(mut.updateItemRunes.socketCount) or 0)))
        item.itemSocketCount = targetCount
        item.sockets = {}
        for i = 1, targetCount do
          table.insert(item.sockets, { group = i - 1 })
        end
      end
      item.runes = {}
      local count = tonumber(item.itemSocketCount) or 0
      local incoming = mut.updateItemRunes.runes or {}
      for i = 1, count do
        local rName = incoming[i]
        if type(rName) == "string" and rName ~= "" and rName ~= "None" then
          item.runes[i] = rName
        else
          item.runes[i] = "None"
        end
      end
      if item.UpdateRunes then
        item:UpdateRunes()
      end
      if item.BuildAndParseRaw then
        item:BuildAndParseRaw()
      end
      build.itemsTab:PopulateSlots()
    end
  end

  if mut.socketJewel and mut.socketJewel.nodeId and mut.socketJewel.rawText then
    local nodeId = tonumber(mut.socketJewel.nodeId)
    local slot = nodeId and build.itemsTab.sockets[nodeId]
    if slot then
      local item = new("Item"):Item(mut.socketJewel.rawText)
      build.itemsTab:AddItem(item, true)
      slot:SetSelItemId(item.id)
      build.itemsTab:UpdateSockets()
      build.itemsTab:PopulateSlots()
    end
  end

  if mut.unsocketJewel and mut.unsocketJewel.nodeId then
    local nodeId = tonumber(mut.unsocketJewel.nodeId)
    local slot = nodeId and build.itemsTab.sockets[nodeId]
    if slot then
      slot:SetSelItemId(0)
      build.itemsTab:UpdateSockets()
      build.itemsTab:PopulateSlots()
    end
  end

  build.buildFlag = true
  runCallback("OnFrame")
end

send_json({ type = "ready" })

while true do
  local line = io.stdin:read("*l")
  if not line then
    break
  end
  if line ~= "" then
    local req, _, dec_err = dkjson.decode(line)
    if not req then
      send_json({ id = "", ok = false, error = "JSON decode error: " .. tostring(dec_err) })
    elseif req.action == "ping" then
      send_json({ id = req.id, ok = true, pong = true })
    elseif req.action == "evaluate_xml" then
      local ok, err = pcall(function()
        loadBuildFromXML(req.xml or "", "Eval")
        if req.injectItem and req.injectItem.rawText then
          local item = new("Item"):Item(req.injectItem.rawText)
          build.itemsTab:AddItem(item, true)
          local slotName = req.injectItem.slotName or item:GetPrimarySlot()
          if slotName and build.itemsTab.slots[slotName] then
            build.itemsTab.slots[slotName]:SetSelItemId(item.id)
            build.itemsTab:PopulateSlots()
          end
          build.buildFlag = true
          runCallback("OnFrame")
        end
      end)
      if not ok then
        send_json({ id = req.id, ok = false, error = tostring(err) })
      else
        local res = extract_calc_result()
        res.id = req.id
        res.ok = true
        send_json(res)
      end
    elseif req.action == "inspect_xml" then
      local out_xml = ""
      local ok, err = pcall(function()
        loadBuildFromXML(req.xml or "", "Inspect")
        runCallback("OnFrame")
        out_xml = build:SaveDB("xml") or (req.xml or "")
      end)
      if not ok then
        send_json({ id = req.id, ok = false, error = tostring(err) })
      else
        local res = extract_calc_result()
        res.id = req.id
        res.ok = true
        res.state = extract_build_state()
        res.xml = out_xml
        send_json(res)
      end
    elseif req.action == "mutate_and_evaluate" then
      local out_xml = ""
      local ok, err = pcall(function()
        loadBuildFromXML(req.xml or "", "Mutate")
        apply_mutations(req.mutations)
        out_xml = build:SaveDB("xml") or (req.xml or "")
      end)
      if not ok then
        send_json({ id = req.id, ok = false, error = tostring(err) })
      else
        local res = extract_calc_result()
        res.id = req.id
        res.ok = true
        res.state = extract_build_state()
        res.xml = out_xml
        send_json(res)
      end
    else
      send_json({ id = req.id, ok = false, error = "Unknown action: " .. tostring(req.action) })
    end
  end
end
