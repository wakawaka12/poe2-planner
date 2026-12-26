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

local function max_hit_num(v)
  if type(v) == "number" and v == v then
    if v == math.huge then return -1 end
    if v == -math.huge then return 0 end
    return v
  end
  return 0
end

local function eval_node_summary(calcFunc, node, cache, counterRef)
  local entry = cache[node.modKey]
  if not entry then
    local out = calcFunc({ addNodes = { [node] = true } }, false)
    local nd = num(out.CombinedDPS)
    if nd <= 0 then nd = num(out.TotalDPS) end
    entry = {
      dps = nd,
      ehp = num(out.TotalEHP),
      life = num(out.Life),
      es = num(out.EnergyShield),
    }
    cache[node.modKey] = entry
    counterRef.count = counterRef.count + 1
    if counterRef.count % 25 == 0 then
      collectgarbage("collect")
    end
  end
  return entry
end

local function json_array(tbl)
  setmetatable(tbl, { __jsontype = "array" })
  return tbl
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

  local mainSk = build and build.calcsTab and build.calcsTab.mainEnv and build.calcsTab.mainEnv.player and build.calcsTab.mainEnv.player.mainSkill
  local mainSt = (mainSk and mainSk.skillTypes) or {}
  local mainSf = (mainSk and mainSk.activeEffect and mainSk.activeEffect.statSet and mainSk.activeEffect.statSet.skillFlags)
    or (mainSk and mainSk.skillFlags)
    or {}
  local mainTotemCount = num(out.TotemsSummoned or out.ActiveTotemLimit)
  local mainIsTotem = (mainSf.totem == true)
    or (SkillType and SkillType.SummonsTotem and mainSt[SkillType.SummonsTotem] == true)
    or (mainTotemCount > 0)

  local fullDpsTotal = num(out.FullDPS)
  local fullDpsSkills = json_array({})
  if type(out.SkillDPS) == "table" then
    for _, sk in ipairs(out.SkillDPS) do
      local dpsVal = num(sk.dps)
      if dpsVal > 0 then
        local cnt = math.max(1, tonumber(sk.count) or 1)
        local tot = dpsVal * cnt
        table.insert(fullDpsSkills, {
          name = tostring(sk.name or ""),
          dps = dpsVal,
          count = cnt,
          totalDps = tot,
          sharePct = fullDpsTotal > 0 and (tot / fullDpsTotal * 100) or 0,
          trigger = type(sk.trigger) == "string" and sk.trigger or "",
          skillPart = type(sk.skillPart) == "string" and sk.skillPart or "",
          source = type(sk.source) == "string" and sk.source or "",
        })
      end
    end
  end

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
      speed = num(out.HitSpeed or out.Speed),
      hitSpeed = num(out.HitSpeed),
      hitChance = num(out.HitChance),
      isTotem = mainIsTotem,
      activeTotemLimit = mainTotemCount > 0 and mainTotemCount or nil,
      igniteDps = num(out.IgniteDPS),
      bleedDps = num(out.BleedDPS),
      poisonDps = num(out.PoisonDPS),
      totalDotDps = num(out.TotalDotDPS or out.TotalDot or out.TotalDotInstance),
      manaCost = num(out.ManaCost),
      manaPerSecondCost = num(out.ManaPerSecondCost),
      fullDps = fullDpsTotal,
      fullDotDps = num(out.FullDotDPS),
      fullDpsSkills = fullDpsSkills,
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
      physicalMaxHit = max_hit_num(out.PhysicalMaximumHitTaken),
      fireMaxHit = max_hit_num(out.FireMaximumHitTaken),
      coldMaxHit = max_hit_num(out.ColdMaximumHitTaken),
      lightningMaxHit = max_hit_num(out.LightningMaximumHitTaken),
      chaosMaxHit = max_hit_num(out.ChaosMaximumHitTaken),
      effMaxHit = max_hit_num(out.SecondMinimalMaximumHitTaken),
      fireResMax = num(out.FireResistMax),
      coldResMax = num(out.ColdResistMax),
      lightningResMax = num(out.LightningResistMax),
      chaosResMax = num(out.ChaosResistMax),
      blockChance = num(out.BlockChance),
      spellBlockChance = num(out.SpellBlockChance),
      str = num(out.Str),
      dex = num(out.Dex),
      int = num(out.Int),
      reqStr = num(out.ReqStr),
      reqDex = num(out.ReqDex),
      reqInt = num(out.ReqInt),
      manaRegen = num(out.ManaRegenRecovery),
      netManaRegen = num(out.NetManaRegen),
      manaUnreserved = num(out.ManaUnreserved),
    },
  }
end

local function extract_build_state()
  local spec = build and build.spec
  local nodes = json_array({})
  local ws1 = json_array({})
  local ws2 = json_array({})
  local ws3 = json_array({})
  local alternateStartNodes = json_array({})
  local disconnectedAllowedNodes = json_array({})
  local freeAllocatedNodes = json_array({})

  if spec and spec.allocNodes then
    local altSeen = {}
    if spec.jewels and spec.tree and spec.tree.classStartNodeNameMap then
      for socketNodeId, itemId in pairs(spec.jewels) do
        if spec.allocNodes[socketNodeId] and tonumber(itemId) and tonumber(itemId) > 0 then
          local item = (spec.GetJewel and spec:GetJewel(itemId)) or (build.itemsTab and build.itemsTab.items and build.itemsTab.items[itemId])
          local altClass = item and item.jewelData and item.jewelData.alternateClassStart
          local startNodeId = altClass and spec.tree.classStartNodeNameMap[altClass]
          if type(startNodeId) == "number" and not altSeen[startNodeId] then
            altSeen[startNodeId] = true
            table.insert(alternateStartNodes, startNodeId)
          end
        end
      end
    end

    local isoSeen = {}
    for id, node in pairs(spec.allocNodes) do
      if type(id) == "number" and node.type ~= "ClassStart" and node.type ~= "AscendClassStart" then
        table.insert(nodes, id)
        local mode = (spec.nodes[id] and spec.nodes[id].allocMode) or 0
        if mode == 1 then
          table.insert(ws1, id)
        elseif mode == 2 then
          table.insert(ws2, id)
        elseif mode == 3 then
          table.insert(ws3, id)
        end
        local hasLeap = node.intuitiveLeapLikesAffecting and #node.intuitiveLeapLikesAffecting > 0
        if (hasLeap or node.connectedToStart == false) and not isoSeen[id] then
          isoSeen[id] = true
          table.insert(disconnectedAllowedNodes, id)
        end
        if node.isFreeAllocate == true then
          table.insert(freeAllocatedNodes, id)
        end
      end
    end
    -- 同时导出当前半径珠宝可隔空点亮但尚未点击的节点，供前端画布直连点击分配
    if spec.nodes then
      for id, node in pairs(spec.nodes) do
        if type(id) == "number" and node.type ~= "ClassStart" and node.type ~= "AscendClassStart" then
          local hasLeap = node.intuitiveLeapLikesAffecting and #node.intuitiveLeapLikesAffecting > 0
          if hasLeap and not isoSeen[id] then
            isoSeen[id] = true
            table.insert(disconnectedAllowedNodes, id)
          end
        end
      end
    end
    table.sort(nodes)
    table.sort(ws1)
    table.sort(ws2)
    table.sort(ws3)
    table.sort(alternateStartNodes)
    table.sort(disconnectedAllowedNodes)
    table.sort(freeAllocatedNodes)
  end

  local pointsUsed, ascUsed, secondaryAscUsed, _, ws1Used, ws2Used, ws3Used = 0, 0, 0, 0, 0, 0, 0
  if spec and spec.CountAllocNodes then
    pointsUsed, ascUsed, secondaryAscUsed, _, ws1Used, ws2Used, ws3Used = spec:CountAllocNodes()
    ws3Used = ws3Used or 0
  end
  local mainOut = (build and build.calcsTab and build.calcsTab.mainOutput) or {}
  local charLv = (build and tonumber(build.characterLevel)) or 1
  local questPointsMax = (build and tonumber(build.maxWeaponSets)) or 24
  if questPointsMax <= 0 then questPointsMax = 24 end
  local extraPoints = math.floor(num(mainOut.ExtraPoints))
  local extraWeaponSetPoints = math.floor(num(mainOut.PassivePointsToWeaponSetPoints))
  local sharedUsed = math.max(0, pointsUsed - ws1Used - ws2Used - ws3Used)
  local regularUsed = sharedUsed + math.max(ws1Used, ws2Used, ws3Used)
  local maxRegularPoints = math.max(0, (charLv - 1) + questPointsMax + extraPoints)
  local maxWeaponSetPoints = questPointsMax + extraWeaponSetPoints
  local passivePoints = {
    regularUsed = regularUsed,
    sharedUsed = sharedUsed,
    weaponSet1Used = ws1Used,
    weaponSet2Used = ws2Used,
    weaponSet3Used = ws3Used,
    ascUsed = ascUsed,
    secondaryAscUsed = secondaryAscUsed,
    questPointsMax = questPointsMax,
    extraPoints = extraPoints,
    extraWeaponSetPoints = extraWeaponSetPoints,
    maxRegularPoints = maxRegularPoints,
    maxWeaponSetPoints = maxWeaponSetPoints,
    maxAscPoints = 8,
  }

  local modDB = build and build.calcsTab and build.calcsTab.mainEnv and build.calcsTab.mainEnv.modDB
  local defaultWs = (build and build.itemsTab and build.itemsTab.activeItemSet and tonumber(build.itemsTab.activeItemSet.weaponSet))
    or ((build and build.itemsTab and build.itemsTab.activeItemSet and build.itemsTab.activeItemSet.useSecondWeaponSet == true) and 2 or 1)
  local useSecondWs = (defaultWs == 2)
  local activeWs = (build and build.calcsTab and build.calcsTab.mainEnv and tonumber(build.calcsTab.mainEnv.weaponSet))
    or defaultWs
  local weaponSetCount = (build and build.itemsTab and build.itemsTab.GetWeaponSetCount and build.itemsTab:GetWeaponSetCount(modDB)) or 2
  if ws3Used > 0 or defaultWs == 3 or activeWs == 3 then
    weaponSetCount = 3
  end

  local function extract_granted_effect_text(ge, gemData, level, quality)
    local desc = (ge and type(ge.description) == "string") and ge.description or ""
    local tagStr = (gemData and type(gemData.tagString) == "string") and gemData.tagString or ""
    local statLines = json_array({})
    local qualityStatLines = json_array({})
    local describeStats = build and build.data and build.data.describeStats
    if ge and describeStats then
      pcall(function()
        local ss = ge.statSets and ge.statSets[1]
        if ss then
          local stats = {}
          for _, cs in ipairs(ss.constantStats or {}) do
            stats[cs[1]] = cs[2]
          end
          local lv = tonumber(level) or 1
          local lvData = ss.levels and (ss.levels[lv] or ss.levels[1]) or nil
          if lvData and ss.stats then
            for idx, sName in ipairs(ss.stats) do
              local v = lvData[idx]
              if v ~= nil then
                stats[sName] = v
              end
            end
          end
          local lines = describeStats(stats, ss.statDescriptionScope or ge.statDescriptionScope or "skill_stat_descriptions", false)
          for _, lineText in ipairs(lines or {}) do
            if type(lineText) == "string" and lineText ~= "" then
              table.insert(statLines, lineText)
            end
          end
        end
      end)
      local qVal = tonumber(quality) or 0
      if qVal > 0 and ge.qualityStats and #ge.qualityStats > 0 then
        pcall(function()
          for _, qual in ipairs(ge.qualityStats) do
            local statSetIdx = (qual[3] and qual[3][1] or 0) + 1
            local statSet = (ge.statSets and (ge.statSets[statSetIdx] or ge.statSets[1])) or nil
            local scope = (statSet and statSet.statDescriptionScope) or ge.statDescriptionScope or "skill_stat_descriptions"
            local qStats = { [qual[1]] = (tonumber(qual[2]) or 0) * qVal }
            local qLines = describeStats(qStats, scope, true)
            for _, lineText in ipairs(qLines or {}) do
              if type(lineText) == "string" and lineText ~= "" then
                table.insert(qualityStatLines, lineText)
              end
            end
          end
        end)
      end
    end
    return {
      description = desc,
      tagString = tagStr,
      statLines = statLines,
      qualityStatLines = qualityStatLines,
    }
  end

  local skills = json_array({})
  if build and build.skillsTab and build.skillsTab.socketGroupList then
    local env = build.calcsTab and build.calcsTab.mainEnv
    local groupIndexMap = {}
    for gIdx, group in ipairs(build.skillsTab.socketGroupList) do
      groupIndexMap[group] = gIdx
    end

    -- 从 PoB2 mainEnv 与 GlobalCache 提取每个启用主动技能的完整计算详情
    local activeSkillsByGroup = {}
    if env and env.player and env.player.activeSkillList then
      for _, sk in ipairs(env.player.activeSkillList) do
        local gIdx = sk.socketGroup and groupIndexMap[sk.socketGroup]
        if gIdx then
          local uuid = cacheSkillUUID(sk, env)
          local cached = GlobalCache and GlobalCache.cachedData and GlobalCache.cachedData.MAIN and GlobalCache.cachedData.MAIN[uuid]
          local act = (cached and cached.ActiveSkill) or sk
          local o = (cached and cached.Env and cached.Env.player and cached.Env.player.output)
            or (sk == env.player.mainSkill and build.calcsTab and build.calcsTab.mainOutput)
            or {}
          local mo = cached and cached.Env and cached.Env.minion and cached.Env.minion.output or nil
          local dmgOut = o
          if num(o.CombinedDPS) == 0 and num(o.TotalDPS) == 0 and mo and (num(mo.CombinedDPS) > 0 or num(mo.TotalDPS) > 0) then
            dmgOut = mo
          end

          local st = act.skillTypes or {}
          local sf = (act.activeEffect and act.activeEffect.statSet and act.activeEffect.statSet.skillFlags) or act.skillFlags or {}
          local sd = sk.skillData or act.skillData or {}

          local skillName = (act.activeEffect and act.activeEffect.grantedEffect and act.activeEffect.grantedEffect.name)
            or (sk.activeEffect and sk.activeEffect.grantedEffect and sk.activeEffect.grantedEffect.name)
            or ""
          local triggeredBy = ""
          if act.triggeredBy then
            triggeredBy = (act.triggeredBy.srcInstance and act.triggeredBy.srcInstance.nameSpec)
              or (act.triggeredBy.gemData and act.triggeredBy.gemData.name)
              or (act.triggeredBy.grantedEffect and act.triggeredBy.grantedEffect.name)
              or ""
          end

          local supportNames = json_array({})
          for _, ef in ipairs(act.effectList or {}) do
            if ef.grantedEffect and ef.grantedEffect.support then
              local sName = (ef.srcInstance and ef.srcInstance.nameSpec)
                or (ef.gemData and ef.gemData.name)
                or ef.grantedEffect.name
              if sName and sName ~= "" then
                table.insert(supportNames, sName)
              end
            end
          end

          local actText = extract_granted_effect_text(
            act.activeEffect and act.activeEffect.grantedEffect,
            act.activeEffect and act.activeEffect.gemData,
            act.activeEffect and act.activeEffect.level,
            act.activeEffect and act.activeEffect.quality
          )

          local totemCount = num(dmgOut.TotemsSummoned or dmgOut.ActiveTotemLimit or o.TotemsSummoned or o.ActiveTotemLimit)
          local isTotemSkill = (sf.totem == true)
            or (SkillType and SkillType.SummonsTotem and st[SkillType.SummonsTotem] == true)
            or (totemCount > 0)

          activeSkillsByGroup[gIdx] = activeSkillsByGroup[gIdx] or json_array({})
          local activeList = activeSkillsByGroup[gIdx]
          table.insert(activeList, {
            activeIndex = #activeList + 1,
            name = skillName,
            triggeredBy = triggeredBy ~= "" and triggeredBy or nil,
            isAttack = st[SkillType.Attack] == true,
            isSpell = st[SkillType.Spell] == true,
            isCurse = st[SkillType.AppliesCurse] == true,
            isMinion = st[SkillType.CreatesMinion] == true,
            isTotem = isTotemSkill,
            activeTotemLimit = totemCount > 0 and totemCount or nil,
            hasReservation = st[SkillType.HasReservation] == true,
            showAverage = sf.showAverage == true,
            totalDps = num(dmgOut.TotalDPS),
            combinedDps = num(dmgOut.CombinedDPS),
            hitAverage = num(dmgOut.AverageDamage or dmgOut.AverageHit),
            critChance = num(dmgOut.CritChance),
            critMultiplier = num(dmgOut.CritMultiplier),
            speed = num(dmgOut.HitSpeed or dmgOut.Speed),
            hitSpeed = num(dmgOut.HitSpeed),
            hitChance = num(dmgOut.HitChance),
            igniteDps = num(dmgOut.IgniteDPS),
            bleedDps = num(dmgOut.BleedDPS),
            poisonDps = num(dmgOut.PoisonDPS),
            totalDotDps = num(dmgOut.TotalDotDPS or dmgOut.TotalDot or dmgOut.TotalDotInstance),
            damageBreakdown = {
              physical = num(dmgOut.PhysicalStoredCombinedAvg),
              fire = num(dmgOut.FireStoredCombinedAvg),
              cold = num(dmgOut.ColdStoredCombinedAvg),
              lightning = num(dmgOut.LightningStoredCombinedAvg),
              chaos = num(dmgOut.ChaosStoredCombinedAvg),
            },
            manaCost = num(o.ManaCost),
            manaPerSecondCost = num(o.ManaPerSecondCost),
            lifeCost = num(o.LifeCost),
            lifePerSecondCost = num(o.LifePerSecondCost),
            esCost = num(o.ESCost),
            rageCost = num(o.RageCost),
            spiritReserved = num(sd.SpiritReservedBase),
            spiritReservedPercent = num(sd.SpiritReservedPercent),
            manaReserved = num(sd.ManaReservedBase),
            manaReservedPercent = num(sd.ManaReservedPercent),
            lifeReserved = num(sd.LifeReservedBase),
            lifeReservedPercent = num(sd.LifeReservedPercent),
            cooldown = num(o.Cooldown),
            duration = num(o.Duration),
            aoeRadiusMetres = num(o.AreaOfEffectRadiusMetres),
            projectileCount = num(o.ProjectileCount),
            curseDelay = num(o.CurseDelay),
            supportNames = supportNames,
            description = actText.description,
            tagString = actText.tagString,
            statLines = actText.statLines,
            qualityStatLines = actText.qualityStatLines,
          })
        end
      end
    end

    for gIdx, group in ipairs(build.skillsTab.socketGroupList) do
      -- 保留装备/天赋赋予的可辅助技能组，仅跳过单颗默认普攻、空占位组及无名内置触发组（如 Thorns）
      local gemCount = #(group.gemList or {})
      local isBareDefault = (group.source == "Default Attack") and (gemCount <= 1)
      local isEmptySource = group.source and (gemCount == 0)
      local isUnnamedSource = false
      if group.source and gemCount > 0 then
        local anyNamed = false
        for _, gem in ipairs(group.gemList) do
          local ns = gem.nameSpec or (gem.gemData and gem.gemData.name) or ""
          local gid = gem.gemId or (gem.gemData and gem.gemData.id) or ""
          if ns ~= "" or gid ~= "" then
            anyNamed = true
            break
          end
        end
        if not anyNamed then
          isUnnamedSource = true
        end
      end
      if not isBareDefault and not isEmptySource and not isUnnamedSource then
        local gems = json_array({})
        if group.gemList then
          for kIdx, gem in ipairs(group.gemList) do
            local gd = gem.gemData
            local ge = (gd and gd.grantedEffect) or gem.grantedEffect
            local de = gem.displayEffect
            local isSup = (ge and ge.support == true) or false
            local baseLevel = tonumber(gem.level) or 1
            local effLevel = (de and tonumber(de.level)) or baseLevel
            local baseQuality = tonumber(gem.quality) or 0
            local effQuality = (de and tonumber(de.quality)) or baseQuality
            local gemText = extract_granted_effect_text(ge, gd, effLevel, effQuality)
            local isSupporting = false
            if isSup and de and de.isSupporting and next(de.isSupporting) ~= nil then
              isSupporting = true
            end
            table.insert(gems, {
              index = kIdx,
              nameSpec = gem.nameSpec or (gd and gd.name) or "",
              gemId = gem.gemId or (gd and gd.id) or "",
              level = baseLevel,
              quality = baseQuality,
              effectiveLevel = effLevel,
              levelBonus = effLevel - baseLevel,
              effectiveQuality = effQuality,
              qualityBonus = effQuality - baseQuality,
              enabled = gem.enabled ~= false,
              isSupport = isSup,
              tier = (gd and tonumber(gd.Tier)) or 0,
              gemFamily = (gd and type(gd.gemFamily) == "string") and gd.gemFamily or "",
              naturalMaxLevel = (gd and tonumber(gd.naturalMaxLevel)) or (isSup and 1 or 20),
              isSupporting = isSupporting,
              superseded = (de and de.superseded == true) or false,
              description = gemText.description,
              tagString = gemText.tagString,
              statLines = gemText.statLines,
              qualityStatLines = gemText.qualityStatLines,
            })
          end
        end
        local wsLocked = (build.skillsTab.IsSocketGroupWeaponSetLocked and build.skillsTab:IsSocketGroupWeaponSetLocked(group)) == true
        local wsForcedBoth = group.forcedBoth == true
        local groupSet1 = group.set1 ~= false
        local groupSet2 = group.set2 ~= false
        local groupSet3 = group.set3 ~= false
        local groupActiveWs = tonumber(group.usingSkillSet)
          or (build.skillsTab.GetSocketGroupWeaponSet and build.skillsTab:GetSocketGroupWeaponSet(group))
          or activeWs

        table.insert(skills, {
          index = gIdx,
          enabled = group.enabled ~= false,
          label = group.label or "",
          mainActiveSkill = tonumber(group.mainActiveSkill) or 1,
          slot = group.slot,
          source = group.source or "",
          set1 = groupSet1,
          set2 = groupSet2,
          set3 = groupSet3,
          weaponSetLocked = wsLocked,
          weaponSetForcedBoth = wsForcedBoth,
          activeWeaponSet = groupActiveWs,
          includeInFullDPS = group.includeInFullDPS == true,
          groupCount = math.max(1, tonumber(group.groupCount) or 1),
          gems = gems,
          activeSkills = activeSkillsByGroup[gIdx] or json_array({}),
        })
      end
    end
  end

  local items = json_array({})
  if build and build.itemsTab and build.itemsTab.orderedSlots then
    local modDB = build.calcsTab and build.calcsTab.mainEnv and build.calcsTab.mainEnv.modDB
    local hasThirdRing = modDB and modDB:Flag(nil, "AdditionalRingSlot") or false
    local hasProsperosCoins = modDB and modDB:Flag(nil, "EnableProsperosCoins") or false
    for _, slot in ipairs(build.itemsTab.orderedSlots) do
      if not slot.nodeId and slot.slotName and not slot.slotName:find("Socket", 1, true) then
        local itemId = tonumber(slot.selItemId) or 0
        local isLimbSlot = slot.slotName:match("^Arm ") or slot.slotName:match("^Leg ")
        local isCoinSlot = slot.slotName:match("^Prospero's Coin")
        local includeSlot = true
        if isLimbSlot and itemId == 0 then
          includeSlot = false
        elseif isCoinSlot and itemId == 0 and not hasProsperosCoins then
          includeSlot = false
        elseif slot.slotName == "Ring 3" and itemId == 0 and not hasThirdRing then
          includeSlot = false
        elseif (slot.slotName == "Weapon 1 Set 3" or slot.slotName == "Weapon 2 Set 3") and itemId == 0 and weaponSetCount < 3 then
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
    local mult = (data and data.gameConstants and tonumber(data.gameConstants["PassiveTreeJewelDistanceMultiplier"])) or 0.84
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
      local radIdx = item and ((spec.GetJewelRadiusIndex and spec:GetJewelRadiusIndex(item)) or item.jewelRadiusIndex) or nil
      local radData = radIdx and data and data.jewelRadius and data.jewelRadius[radIdx] or nil
      local fnKeystones = json_array({})
      if item and item.jewelData and item.jewelData.fromNothingKeystone and item.jewelData.fromNothingKeystones and spec.tree and spec.tree.keystoneMap then
        for keyName, enabledFlag in pairs(item.jewelData.fromNothingKeystones) do
          if enabledFlag then
            local kn = spec.tree.keystoneMap[keyName]
            if kn and kn.id then
              table.insert(fnKeystones, {
                nodeId = kn.id,
                name = kn.dn or tostring(keyName),
              })
            end
          end
        end
        table.sort(fnKeystones, function(a, b) return a.nodeId < b.nodeId end)
      end
      table.insert(jewels, {
        nodeId = nodeId,
        itemId = itemId,
        name = item and (item.title or item.name) or "",
        baseName = item and item.baseName or "",
        rarity = item and item.rarity or "",
        raw = item and item.raw or "",
        mods = json_array({}),
        radiusIndex = radIdx or 0,
        radiusInner = radData and math.floor((tonumber(radData.inner) or 0) * mult + 0.5) or 0,
        radiusOuter = radData and math.floor((tonumber(radData.outer) or 0) * mult + 0.5) or 0,
        radiusLabel = radData and radData.label or "",
        radiusColor = radData and radData.col or "",
        fromNothingKeystones = fnKeystones,
      })
    end
  end

  local currentAnointName = ""
  if build and build.itemsTab and build.itemsTab.slots and build.itemsTab.slots["Amulet"] then
    local amSlot = build.itemsTab.slots["Amulet"]
    local amId = tonumber(amSlot.selItemId) or 0
    local amItem = amId > 0 and build.itemsTab.items[amId] or nil
    if amItem and amItem.enchantModLines then
      for _, modLine in ipairs(amItem.enchantModLines) do
        local lineText = type(modLine) == "table" and modLine.line or nil
        if type(lineText) == "string" then
          local allocated = lineText:match("^Allocates%s+(.+)$")
          if allocated and allocated ~= "" then
            currentAnointName = allocated:gsub("^%s+", ""):gsub("%s+$", "")
            break
          end
        end
      end
    end
  end

  local ci = (build and build.configTab and build.configTab.input) or {}
  local customModsText = ""
  if build and build.configTab and build.configTab.configSets then
    local cset = build.configTab.configSets[build.configTab.activeConfigSetId or 1]
    if cset and cset.customModsList then
      local parts = {}
      for _, blk in ipairs(cset.customModsList) do
        if blk and blk.enabled ~= false and type(blk.text) == "string" and blk.text ~= "" then
          table.insert(parts, blk.text)
        end
      end
      customModsText = table.concat(parts, "\n")
    end
  end

  local enemyIsBoss = ci.enemyIsBoss
  if enemyIsBoss ~= "None" and enemyIsBoss ~= "Boss" and enemyIsBoss ~= "Pinnacle" and enemyIsBoss ~= "Uber" then
    enemyIsBoss = "Pinnacle"
  end

  local configState = {
    enemyIsBoss = enemyIsBoss,
    enemyLevel = tonumber(ci.enemyLevel),
    usePowerCharges = ci.usePowerCharges == true,
    overridePowerCharges = tonumber(ci.overridePowerCharges),
    useFrenzyCharges = ci.useFrenzyCharges == true,
    overrideFrenzyCharges = tonumber(ci.overrideFrenzyCharges),
    useEnduranceCharges = ci.useEnduranceCharges == true,
    overrideEnduranceCharges = tonumber(ci.overrideEnduranceCharges),
    conditionCritRecently = ci.conditionCritRecently == true,
    conditionKilledRecently = ci.conditionKilledRecently == true,
    conditionBeenHitRecently = ci.conditionBeenHitRecently == true,
    conditionLeeching = ci.conditionLeeching == true,
    conditionLowLife = ci.conditionLowLife == true,
    conditionFullLife = ci.conditionFullLife == true,
    conditionFullEnergyShield = ci.conditionFullEnergyShield == true,
    multiplierNearbyEnemies = tonumber(ci.multiplierNearbyEnemies),
    conditionEnemyShocked = ci.conditionEnemyShocked == true,
    conditionShockEffect = tonumber(ci.conditionShockEffect),
    conditionEnemyChilled = ci.conditionEnemyChilled == true,
    conditionEnemyFrozen = ci.conditionEnemyFrozen == true,
    conditionEnemyIgnited = ci.conditionEnemyIgnited == true,
    conditionEnemyBleeding = ci.conditionEnemyBleeding == true,
    conditionEnemyPoisoned = ci.conditionEnemyPoisoned == true,
    conditionEnemyIntimidated = ci.conditionEnemyIntimidated == true,
    conditionEnemyUnnerved = ci.conditionEnemyUnnerved == true,
    conditionEnemyCoveredInAsh = ci.conditionEnemyCoveredInAsh == true,
    conditionEnemyFireExposure = ci.conditionEnemyFireExposure == true,
    conditionEnemyColdExposure = ci.conditionEnemyColdExposure == true,
    conditionEnemyLightningExposure = ci.conditionEnemyLightningExposure == true,
    customMods = customModsText,
  }

  return {
    className = (spec and spec.curClassName) or "",
    ascendClassName = (spec and spec.curAscendClassName) or "None",
    level = (build and build.characterLevel) or 1,
    mainSocketGroup = (build and tonumber(build.mainSocketGroup)) or 1,
    activeWeaponSet = activeWs,
    defaultWeaponSet = defaultWs,
    weaponSetCount = weaponSetCount,
    useSecondWeaponSet = useSecondWs,
    currentAnointName = currentAnointName,
    config = configState,
    tree = {
      nodes = nodes,
      weaponSet1Nodes = ws1,
      weaponSet2Nodes = ws2,
      weaponSet3Nodes = ws3,
      alternateStartNodes = alternateStartNodes,
      disconnectedAllowedNodes = disconnectedAllowedNodes,
      freeAllocatedNodes = freeAllocatedNodes,
      passivePoints = passivePoints,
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

  if mut.mainActiveSkill and mut.mainActiveSkill.groupIndex then
    local gi = tonumber(mut.mainActiveSkill.groupIndex)
    local ai = tonumber(mut.mainActiveSkill.activeIndex) or 1
    if gi and build.skillsTab and build.skillsTab.socketGroupList[gi] then
      build.mainSocketGroup = gi
      build.skillsTab.socketGroupList[gi].mainActiveSkill = ai
      build.skillsTab.socketGroupList[gi].mainActiveSkillCalcs = ai
    end
  end

  if mut.config and build and build.configTab then
    build.configTab.input = build.configTab.input or {}
    local ci = build.configTab.input
    local boolKeys = {
      "usePowerCharges", "useFrenzyCharges", "useEnduranceCharges",
      "conditionCritRecently", "conditionKilledRecently", "conditionBeenHitRecently",
      "conditionLeeching", "conditionLowLife", "conditionFullLife", "conditionFullEnergyShield",
      "conditionEnemyShocked", "conditionEnemyChilled", "conditionEnemyFrozen",
      "conditionEnemyIgnited", "conditionEnemyBleeding", "conditionEnemyPoisoned",
      "conditionEnemyIntimidated", "conditionEnemyUnnerved", "conditionEnemyCoveredInAsh",
      "conditionEnemyFireExposure", "conditionEnemyColdExposure", "conditionEnemyLightningExposure",
    }
    for _, k in ipairs(boolKeys) do
      if mut.config[k] ~= nil then
        ci[k] = (mut.config[k] == true)
      end
    end
    if type(mut.config.enemyIsBoss) == "string" then
      local b = mut.config.enemyIsBoss
      if b == "None" or b == "Boss" or b == "Pinnacle" or b == "Uber" then
        ci.enemyIsBoss = b
      end
    end
    local numKeys = {
      "enemyLevel", "overridePowerCharges", "overrideFrenzyCharges",
      "overrideEnduranceCharges", "multiplierNearbyEnemies", "conditionShockEffect",
    }
    for _, k in ipairs(numKeys) do
      if mut.config[k] ~= nil then
        local v = tonumber(mut.config[k])
        if v == nil or v <= 0 then
          ci[k] = nil
        else
          ci[k] = v
        end
      end
    end
    if type(mut.config.customMods) == "string" and build.configTab.configSets then
      local cset = build.configTab.configSets[build.configTab.activeConfigSetId or 1]
      if cset then
        cset.customModsList = { { title = "Default", enabled = true, text = mut.config.customMods } }
        ci.customMods = nil
      end
    end
    if build.configTab.BuildModList then
      build.configTab:BuildModList()
    end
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
    if mut.tree.weaponSet3Nodes then
      for _, id in ipairs(mut.tree.weaponSet3Nodes) do wsMap[tonumber(id)] = 3 end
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

  if mut.setSkillWeaponSet and mut.setSkillWeaponSet.groupIndex and build.skillsTab and build.skillsTab.socketGroupList then
    local g = build.skillsTab.socketGroupList[tonumber(mut.setSkillWeaponSet.groupIndex)]
    if g then
      local locked = build.skillsTab.IsSocketGroupWeaponSetLocked and build.skillsTab:IsSocketGroupWeaponSetLocked(g)
      if not locked and not g.forcedBoth then
        local s1 = mut.setSkillWeaponSet.set1 == true
        local s2 = mut.setSkillWeaponSet.set2 == true
        local s3
        if mut.setSkillWeaponSet.set3 ~= nil then
          s3 = mut.setSkillWeaponSet.set3 == true
        else
          s3 = (s1 and s2)
        end
        if not s1 and not s2 and not s3 then
          s1 = true
          s2 = true
          s3 = true
        end
        g.set1 = s1
        g.set2 = s2
        g.set3 = s3
        build.skillsTab:ProcessSocketGroup(g)
      end
    end
  end

  if mut.setSkillFullDps and mut.setSkillFullDps.groupIndex and build.skillsTab and build.skillsTab.socketGroupList then
    local g = build.skillsTab.socketGroupList[tonumber(mut.setSkillFullDps.groupIndex)]
    if g then
      if mut.setSkillFullDps.includeInFullDPS ~= nil then
        g.includeInFullDPS = (mut.setSkillFullDps.includeInFullDPS == true)
      end
      if mut.setSkillFullDps.groupCount ~= nil then
        local cnt = math.floor(tonumber(mut.setSkillFullDps.groupCount) or 1)
        g.groupCount = math.max(1, math.min(99, cnt))
      end
      build.skillsTab:ProcessSocketGroup(g)
    end
  end

  if mut.anointAmulet and build.itemsTab and build.itemsTab.slots and build.itemsTab.slots["Amulet"] then
    local slot = build.itemsTab.slots["Amulet"]
    local itemId = tonumber(slot.selItemId) or 0
    local item = itemId > 0 and build.itemsTab.items[itemId] or nil
    local targetName = type(mut.anointAmulet.notableName) == "string"
      and mut.anointAmulet.notableName:gsub("^%s+", ""):gsub("%s+$", "")
      or ""
    if not item and targetName ~= "" then
      item = new("Item"):Item("Rarity: RARE\nAnointed Amulet\nAmber Amulet\nImplicits: 0")
      build.itemsTab:AddItem(item, true)
      slot:SetSelItemId(item.id)
    end
    if item then
      item.enchantModLines = item.enchantModLines or {}
      local filtered = {}
      for _, ml in ipairs(item.enchantModLines) do
        local lineText = type(ml) == "table" and ml.line or ""
        if not lineText:match("^Allocates%s+") then
          table.insert(filtered, ml)
        end
      end
      if targetName ~= "" then
        table.insert(filtered, 1, { enchant = true, line = "Allocates " .. targetName })
      end
      item.enchantModLines = filtered
      if item.BuildAndParseRaw then
        item:BuildAndParseRaw()
      end
      build.itemsTab:PopulateSlots()
    end
  end

  if mut.activeWeaponSet == 1 or mut.activeWeaponSet == 2 or mut.activeWeaponSet == 3 then
    if build.itemsTab and build.itemsTab.activeItemSet then
      build.itemsTab.activeItemSet.weaponSet = mut.activeWeaponSet
      build.itemsTab.activeItemSet.useSecondWeaponSet = (mut.activeWeaponSet == 2)
      build.itemsTab:PopulateSlots()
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
      if type(mut.updateGem.nameSpec) == "string" and mut.updateGem.nameSpec ~= "" and mut.updateGem.nameSpec ~= gem.nameSpec then
        gem.nameSpec = mut.updateGem.nameSpec
        gem.gemId = nil
        gem.variantId = nil
        gem.skillId = nil
        gem.gemData = nil
        gem.grantedEffect = nil
      end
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
      set1 = true,
      set2 = true,
      set3 = true,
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
      if build.spec and build.spec.BuildAllDependsAndPaths then
        build.spec:BuildAllDependsAndPaths()
      end
    end
  end

  if mut.unsocketJewel and mut.unsocketJewel.nodeId then
    local nodeId = tonumber(mut.unsocketJewel.nodeId)
    local slot = nodeId and build.itemsTab.sockets[nodeId]
    if slot then
      slot:SetSelItemId(0)
      build.itemsTab:UpdateSockets()
      build.itemsTab:PopulateSlots()
      if build.spec and build.spec.BuildAllDependsAndPaths then
        build.spec:BuildAllDependsAndPaths()
      end
    end
  end

  if wipeGlobalCache then
    wipeGlobalCache()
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
    elseif req.action == "get_gem_catalog" then
      local catalog = {}
      local gemsTbl = (build and build.data and build.data.gems) or (data and data.gems) or {}
      for tblKey, gd in pairs(gemsTbl) do
        if type(gd) == "table" and gd.name and gd.name ~= "" then
          local ge = gd.grantedEffect
          catalog[gd.name] = {
            description = (ge and type(ge.description) == "string") and ge.description or "",
            tagString = (type(gd.tagString) == "string") and gd.tagString or "",
            pobGemId = (type(tblKey) == "string") and tblKey or "",
            gameId = (type(gd.gameId) == "string") and gd.gameId or "",
            variantId = (type(gd.variantId) == "string") and gd.variantId or "",
            grantedEffectId = (type(gd.grantedEffectId) == "string") and gd.grantedEffectId or "",
            isSupport = (ge and ge.support == true) or false,
            tier = tonumber(gd.Tier) or 0,
            gemFamily = (type(gd.gemFamily) == "string") and gd.gemFamily or "",
            naturalMaxLevel = tonumber(gd.naturalMaxLevel) or ((ge and ge.support == true) and 1 or 20),
          }
        end
      end
      send_json({ id = req.id, ok = true, catalog = catalog })
    elseif req.action == "node_power" then
      local payload = nil
      local ok, err = pcall(function()
        loadBuildFromXML(req.xml or "", "NodePower")
        runCallback("OnFrame")
        local maxDist = math.max(1, math.min(4, tonumber(req.maxDist) or 3))
        local calcFunc, calcBase = build.calcsTab:GetMiscCalculator()
        local baseDps = num(calcBase.CombinedDPS)
        if baseDps <= 0 then baseDps = num(calcBase.TotalDPS) end
        local baseEhp = num(calcBase.TotalEHP)
        local baseLife = num(calcBase.Life)
        local baseEs = num(calcBase.EnergyShield)
        local granted = (build.calcsTab and build.calcsTab.mainEnv and build.calcsTab.mainEnv.grantedPassives) or {}
        local curAsc = build.spec and build.spec.curAscendClassName
        local cache = {}
        local evalCounter = { count = 0 }
        local evaluated = 0
        local list = {}
        for nodeId, node in pairs(build.spec.nodes) do
          local dist = tonumber(node.pathDist) or 1000
          if type(nodeId) == "number" and not node.alloc and node.modKey ~= "" and not granted[nodeId] and dist >= 1 and dist <= maxDist and (not node.ascendancyName or node.ascendancyName == curAsc) then
            evaluated = evaluated + 1
            local entry = eval_node_summary(calcFunc, node, cache, evalCounter)
            local dpsDelta = entry.dps - baseDps
            local ehpDelta = entry.ehp - baseEhp
            local dpsPct = baseDps > 0 and (dpsDelta / baseDps * 100) or 0
            local ehpPct = baseEhp > 0 and (ehpDelta / baseEhp * 100) or 0
            if math.abs(dpsPct) >= 0.05 or math.abs(ehpPct) >= 0.05 then
              table.insert(list, {
                id = nodeId,
                dist = dist,
                dpsDelta = dpsDelta,
                dpsDeltaPct = dpsPct,
                ehpDelta = ehpDelta,
                ehpDeltaPct = ehpPct,
                dpsPerPointPct = dpsPct / dist,
                ehpPerPointPct = ehpPct / dist,
                lifeDelta = entry.life - baseLife,
                esDelta = entry.es - baseEs,
              })
            end
          end
        end
        cache = nil
        collectgarbage("collect")
        table.sort(list, function(a, b) return a.dpsDeltaPct > b.dpsDeltaPct end)
        payload = {
          maxDist = maxDist,
          baseDps = baseDps,
          baseEhp = baseEhp,
          evaluatedCount = evaluated,
          nodes = json_array(list),
        }
      end)
      if not ok then
        send_json({ id = req.id, ok = false, error = tostring(err) })
      else
        payload.id = req.id
        payload.ok = true
        send_json(payload)
      end
    elseif req.action == "anoint_power" then
      local payload = nil
      local ok, err = pcall(function()
        loadBuildFromXML(req.xml or "", "AnointPower")
        runCallback("OnFrame")
        local currentAnointName = ""
        if build and build.itemsTab and build.itemsTab.slots and build.itemsTab.slots["Amulet"] then
          local amId = tonumber(build.itemsTab.slots["Amulet"].selItemId) or 0
          local amItem = amId > 0 and build.itemsTab.items[amId] or nil
          if amItem and amItem.enchantModLines then
            for _, modLine in ipairs(amItem.enchantModLines) do
              local lt = type(modLine) == "table" and modLine.line or nil
              if type(lt) == "string" then
                local alloc = lt:match("^Allocates%s+(.+)$")
                if alloc and alloc ~= "" then
                  currentAnointName = alloc:gsub("^%s+", ""):gsub("%s+$", "")
                  break
                end
              end
            end
          end
        end

        local calcFunc, calcBase = build.calcsTab:GetMiscCalculator()
        local baseDps = num(calcBase.CombinedDPS)
        if baseDps <= 0 then baseDps = num(calcBase.TotalDPS) end
        local baseEhp = num(calcBase.TotalEHP)
        local baseLife = num(calcBase.Life)
        local baseEs = num(calcBase.EnergyShield)
        local granted = (build.calcsTab and build.calcsTab.mainEnv and build.calcsTab.mainEnv.grantedPassives) or {}
        local cache = {}
        local evalCounter = { count = 0 }
        local startedClock = os.clock()
        local maxSec = 14
        local evaluated = 0
        local allEntries = {}
        for nodeId, node in pairs(build.spec.nodes) do
          if type(nodeId) == "number" and node.type == "Notable" and not node.ascendancyName and not node.alloc and not granted[nodeId] and node.modKey ~= "" and type(node.dn) == "string" and node.dn ~= "" then
            evaluated = evaluated + 1
            local entry = eval_node_summary(calcFunc, node, cache, evalCounter)
            local dpsDelta = entry.dps - baseDps
            local ehpDelta = entry.ehp - baseEhp
            local dpsPct = baseDps > 0 and (dpsDelta / baseDps * 100) or 0
            local ehpPct = baseEhp > 0 and (ehpDelta / baseEhp * 100) or 0
            if dpsPct > 0.01 or ehpPct > 0.01 then
              table.insert(allEntries, {
                id = nodeId,
                name = node.dn,
                dpsDelta = dpsDelta,
                dpsDeltaPct = dpsPct,
                ehpDelta = ehpDelta,
                ehpDeltaPct = ehpPct,
                lifeDelta = entry.life - baseLife,
                esDelta = entry.es - baseEs,
                stats = json_array(node.sd or {}),
              })
            end
            if evaluated % 10 == 0 and (os.clock() - startedClock) >= maxSec then
              break
            end
          end
        end
        cache = nil
        collectgarbage("collect")

        local byDpsAll = {}
        local byEhpAll = {}
        for _, e in ipairs(allEntries) do
          if e.dpsDeltaPct > 0.01 then table.insert(byDpsAll, e) end
          if e.ehpDeltaPct > 0.01 then table.insert(byEhpAll, e) end
        end
        table.sort(byDpsAll, function(a, b)
          if a.dpsDeltaPct ~= b.dpsDeltaPct then return a.dpsDeltaPct > b.dpsDeltaPct end
          return a.ehpDeltaPct > b.ehpDeltaPct
        end)
        table.sort(byEhpAll, function(a, b)
          if a.ehpDeltaPct ~= b.ehpDeltaPct then return a.ehpDeltaPct > b.ehpDeltaPct end
          return a.dpsDeltaPct > b.dpsDeltaPct
        end)
        local byDps = json_array({})
        for i = 1, math.min(20, #byDpsAll) do table.insert(byDps, byDpsAll[i]) end
        local byEhp = json_array({})
        for i = 1, math.min(20, #byEhpAll) do table.insert(byEhp, byEhpAll[i]) end

        payload = {
          baseDps = baseDps,
          baseEhp = baseEhp,
          currentAnointName = currentAnointName,
          evaluatedCount = evaluated,
          byDps = byDps,
          byEhp = byEhp,
        }
      end)
      if not ok then
        send_json({ id = req.id, ok = false, error = tostring(err) })
      else
        payload.id = req.id
        payload.ok = true
        send_json(payload)
      end
    elseif req.action == "damage_analysis" then
      local payload = nil
      local ok, err = pcall(function()
        loadBuildFromXML(req.xml or "", "DamageAnalysis")
        runCallback("OnFrame")
        local mainEnv = build.calcsTab and build.calcsTab.mainEnv
        local sk = mainEnv and mainEnv.player and mainEnv.player.mainSkill
        local o = (build.calcsTab and build.calcsTab.mainOutput) or {}
        local sml = sk and sk.skillModList
        local scfg = sk and sk.skillCfg
        local skillName = (sk and sk.activeEffect and sk.activeEffect.grantedEffect and sk.activeEffect.grantedEffect.name) or ""

        local typeMods = {
          { type = "Physical", mods = { "Damage", "PhysicalDamage" } },
          { type = "Fire", mods = { "Damage", "FireDamage", "ElementalDamage" } },
          { type = "Cold", mods = { "Damage", "ColdDamage", "ElementalDamage" } },
          { type = "Lightning", mods = { "Damage", "LightningDamage", "ElementalDamage" } },
          { type = "Chaos", mods = { "Damage", "ChaosDamage" } },
        }
        local stages = json_array({})
        for _, specType in ipairs(typeMods) do
          local t = specType.type
          local summedMin = num(o[t .. "SummedMinBase"])
          local summedMax = num(o[t .. "SummedMaxBase"])
          local combinedAvg = num(o[t .. "StoredCombinedAvg"])
          local hitAvg = num(o[t .. "HitAverage"])
          if summedMax > 0 or combinedAvg > 0 or hitAvg > 0 then
            table.insert(stages, {
              type = t,
              baseMin = num(o[t .. "MinBase"]),
              baseMax = num(o[t .. "MaxBase"]),
              summedMin = summedMin,
              summedMax = summedMax,
              incPct = sml and scfg and num(sml:Sum("INC", scfg, unpack(specType.mods))) or 0,
              moreMult = sml and scfg and num(sml:More(scfg, unpack(specType.mods))) or 1,
              hitAvg = hitAvg,
              combinedAvg = combinedAvg,
            })
          end
        end

        local calcFunc, calcBase = build.calcsTab:GetMiscCalculator()
        local baseDps = num(calcBase.CombinedDPS)
        if baseDps <= 0 then baseDps = num(calcBase.TotalDPS) end
        local baseEhp = num(calcBase.TotalEHP)
        local probes = {
          { key = "incDmg", label = "+20% 伤害提高", category = "offence", mod = { "Damage", "INC", 20 } },
          { key = "moreDmg", label = "+10% 更多伤害", category = "offence", mod = { "Damage", "MORE", 10 } },
          { key = "critChance", label = "+30% 暴击率提高", category = "offence", mod = { "CritChance", "INC", 30 } },
          { key = "critMulti", label = "+20% 暴击伤害加成", category = "offence", mod = { "CritMultiplier", "INC", 20 } },
          { key = "speed", label = "+10% 攻施速度", category = "offence", mod = { "Speed", "INC", 10 } },
          { key = "life", label = "+100 最大生命", category = "defence", mod = { "Life", "BASE", 100 } },
          { key = "es", label = "+100 能量护盾", category = "defence", mod = { "EnergyShield", "BASE", 100 } },
        }
        local marginalGains = json_array({})
        for _, p in ipairs(probes) do
          local ml = new("ModList"):ModList()
          ml:NewMod(p.mod[1], p.mod[2], p.mod[3], "MarginalProbe")
          local fakeNode = { id = -999, dn = "Probe", type = "Normal", modList = ml }
          local out = calcFunc({ addNodes = { [fakeNode] = true } }, false)
          local nextDps = num(out.CombinedDPS)
          if nextDps <= 0 then nextDps = num(out.TotalDPS) end
          local dpsPct = baseDps > 0 and ((nextDps - baseDps) / baseDps * 100) or 0
          local ehpPct = baseEhp > 0 and ((num(out.TotalEHP) - baseEhp) / baseEhp * 100) or 0
          table.insert(marginalGains, {
            key = p.key,
            label = p.label,
            category = p.category,
            dpsDeltaPct = dpsPct,
            ehpDeltaPct = ehpPct,
          })
        end

        payload = {
          skillName = skillName,
          overall = {
            combinedDps = num(o.CombinedDPS),
            totalDps = num(o.TotalDPS),
            totalDotDps = num(o.TotalDotDPS or o.TotalDot or o.TotalDotInstance),
            averageHit = num(o.AverageDamage or o.AverageHit),
            critChance = num(o.CritChance),
            critMultiplier = num(o.CritMultiplier),
            critEffect = num(o.CritEffect) > 0 and num(o.CritEffect) or 1,
            hitChance = num(o.HitChance),
            speed = num(o.Speed),
            speedIncPct = sml and scfg and num(sml:Sum("INC", scfg, "Speed")) or 0,
            speedMoreMult = sml and scfg and num(sml:More(scfg, "Speed")) or 1,
            dpsMultiplier = num(o.DpsMultiplier) > 0 and num(o.DpsMultiplier) or 1,
          },
          stages = stages,
          marginalGains = marginalGains,
        }
      end)
      if not ok then
        send_json({ id = req.id, ok = false, error = tostring(err) })
      else
        payload.id = req.id
        payload.ok = true
        send_json(payload)
      end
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
    elseif req.action == "import_character_json" then
      local out_xml = ""
      local ok, err = pcall(function()
        loadBuildFromXML(req.baseXml or "", "CharacterImport")
        runCallback("OnFrame")

        local charData = req.character
        if type(charData) == "table" and type(charData.character) == "table" then
          charData = charData.character
        end
        if type(charData) ~= "table" then
          error("无效的 GGG 角色 JSON 数据")
        end

        charData.name = charData.name or "Character"
        charData.class = charData.class or "Witch"
        charData.league = charData.league or "Standard"
        charData.level = tonumber(charData.level) or 1

        if build and build.latestTree and build.latestTree.internalAscendNameMap and build.latestTree.internalAscendNameMap[charData.class] then
          charData.class = build.latestTree.internalAscendNameMap[charData.class].ascendClass.name
        end

        charData.passives = type(charData.passives) == "table" and charData.passives or {}
        charData.passives.hashes = type(charData.passives.hashes) == "table" and charData.passives.hashes or {}
        charData.passives.specialisations = type(charData.passives.specialisations) == "table" and charData.passives.specialisations or {}
        charData.passives.skill_overrides = type(charData.passives.skill_overrides) == "table" and charData.passives.skill_overrides or {}
        charData.passives.jewel_data = type(charData.passives.jewel_data) == "table" and charData.passives.jewel_data or {}
        charData.passives.quest_stats = type(charData.passives.quest_stats) == "table" and charData.passives.quest_stats or {}
        charData.jewels = type(charData.jewels) == "table" and charData.jewels or {}
        charData.equipment = type(charData.equipment) == "table" and charData.equipment or {}
        charData.skills = type(charData.skills) == "table" and charData.skills or {}

        for idx, eqItem in ipairs(charData.equipment) do
          if type(eqItem) == "table" then
            if type(eqItem.id) ~= "string" or eqItem.id == "" then
              eqItem.id = "import-eq-" .. tostring(idx)
            end
            eqItem.name = type(eqItem.name) == "string" and eqItem.name or ""
            eqItem.typeLine = type(eqItem.typeLine) == "string" and eqItem.typeLine or ""
            eqItem.ilvl = tonumber(eqItem.ilvl) or 80
            eqItem.frameType = tonumber(eqItem.frameType) or 2
          end
        end
        for idx, jewelItem in ipairs(charData.jewels) do
          if type(jewelItem) == "table" then
            if type(jewelItem.id) ~= "string" or jewelItem.id == "" then
              jewelItem.id = "import-jewel-" .. tostring(idx)
            end
            jewelItem.name = type(jewelItem.name) == "string" and jewelItem.name or ""
            jewelItem.typeLine = type(jewelItem.typeLine) == "string" and jewelItem.typeLine or ""
            jewelItem.ilvl = tonumber(jewelItem.ilvl) or 80
            jewelItem.frameType = tonumber(jewelItem.frameType) or 2
          end
        end
        local function norm_skill(sk)
          if type(sk) ~= "table" then return end
          sk.typeLine = type(sk.typeLine) == "string" and sk.typeLine or ""
          sk.properties = type(sk.properties) == "table" and sk.properties or {}
          if type(sk.socketedItems) == "table" then
            for _, sub in ipairs(sk.socketedItems) do
              norm_skill(sub)
            end
          end
        end
        for _, sk in ipairs(charData.skills) do
          norm_skill(sk)
        end

        if build.importTab and build.importTab.controls then
          if build.importTab.controls.charImportTreeClearJewels then
            build.importTab.controls.charImportTreeClearJewels.state = true
          end
          if build.importTab.controls.charImportItemsClearItems then
            build.importTab.controls.charImportItemsClearItems.state = true
          end
          if build.importTab.controls.charImportItemsClearSkills then
            build.importTab.controls.charImportItemsClearSkills.state = true
          end
          if build.importTab.controls.charImportItemsIgnoreWeaponSwap then
            build.importTab.controls.charImportItemsIgnoreWeaponSwap.state = false
          end
        end

        build.buildName = charData.name or build.buildName or "Character"
        build.importTab:ImportPassiveTreeAndJewels(charData)
        build.importTab:ImportItemsAndSkills(charData)
        build.buildFlag = true
        runCallback("OnFrame")
        out_xml = build:SaveDB("xml") or (req.baseXml or "")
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
