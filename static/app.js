(function () {
    "use strict";

    // =========================================================================
    //  Config
    // =========================================================================
    var LANES = [
        { id: "user",    label: "User",          color: "#4285f4" },
        { id: "backend", label: "Backend",       color: "#34a853" },
        { id: "gemini",  label: "Gemini",        color: "#fbbc05" },
        { id: "control", label: "Control Plane", color: "#9c27b0" }, // Meta tools
        { id: "world",   label: "World",         color: "#ea4335" }, // External tools
    ];

    var TYPE_COLORS = {
        user_message:   "#4285f4",
        api_call:       "#34a853",
        model_response: "#fbbc05",
        function_call:  "#ea4335", // Default tool color
        meta_call:      "#9c27b0", // Meta tool color
        tool_result:    "#607d8b",
        final_response: "#00bcd4",
        error:          "#f44336",
        thought:        "#ab47bc",
    };

    var META_TOOLS = new Set([
        "update_hypothesis",
        "update_todo_list",
        "update_rubric",
        "register_system"
    ]);

    // =========================================================================
    //  State
    // =========================================================================
    var sessionId   = null;
    var allSteps    = [];
    var turnCount   = 0;
    var currentView = "sequence";

    // We no longer keep a single global state. 
    // Instead, we compute state snapshots for every step.

    // Sequence diagram incremental state
    var seqInitialized = false;
    var seqDrawnCount  = 0;
    var seqLaneX       = {};

    // DAG state
    var newStepIds = new Set();

    // =========================================================================
    //  DOM
    // =========================================================================
    var chatMessages  = document.getElementById("chat-messages");
    var chatSuggest   = document.getElementById("chat-suggestions");
    var promptInput   = document.getElementById("prompt-input");
    var sendBtn       = document.getElementById("send-btn");
    var emptyState    = document.getElementById("empty-state");
    var seqContainer  = document.getElementById("diagram-container");
    var dagContainer  = document.getElementById("dag-container");
    
    // Panel elements
    var detailEmpty   = document.getElementById("detail-empty");
    var detailContent = document.getElementById("detail-content");
    var detailBadge   = document.getElementById("detail-badge");
    var detailTitle   = document.getElementById("detail-title");
    var detailMeta    = document.getElementById("detail-meta");
    var detailJson    = document.getElementById("detail-json");
    
    var tabDetails    = document.getElementById("tab-details");
    var tabBoard      = document.getElementById("tab-board");
    var boardHypothesis = document.getElementById("board-hypothesis-content");
    var boardTodo       = document.getElementById("board-todo-content");
    var boardRubric     = document.getElementById("board-rubric-content");
    var boardSystems    = document.getElementById("board-systems-content");

    // =========================================================================
    //  Events
    // =========================================================================
    sendBtn.addEventListener("click", function () { submitPrompt(promptInput.value); });
    promptInput.addEventListener("keydown", function (e) {
        if (e.key === "Enter") submitPrompt(promptInput.value);
    });

    document.querySelectorAll(".suggestion-btn").forEach(function (btn) {
        btn.addEventListener("click", function () {
            submitPrompt(btn.dataset.prompt);
        });
    });

    document.querySelectorAll(".toggle-btn").forEach(function (btn) {
        btn.addEventListener("click", function () {
            document.querySelectorAll(".toggle-btn").forEach(function (b) { b.classList.remove("active"); });
            btn.classList.add("active");
            currentView = btn.dataset.view;
            switchView();
        });
    });

    // Tab switching
    document.querySelectorAll(".panel-tab").forEach(function (btn) {
        btn.addEventListener("click", function () {
            document.querySelectorAll(".panel-tab").forEach(function (b) { b.classList.remove("active"); });
            btn.classList.add("active");
            
            if (btn.dataset.tab === "details") {
                tabDetails.classList.remove("hidden");
                tabBoard.classList.add("hidden");
            } else {
                tabDetails.classList.add("hidden");
                tabBoard.classList.remove("hidden");
                // When switching to board, render state of currently selected step (if any),
                // or the latest state if none selected.
                var selectedStepId = detailBadge.textContent;
                var step = allSteps.find(function(s) { return s.step_number == selectedStepId; });
                renderAgentState(step ? step.stateSnapshot : getLastState());
            }
        });
    });

    document.getElementById("new-chat-btn").addEventListener("click", function () {
        if (sessionId) {
            fetch("/api/reset", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ session_id: sessionId }),
            });
        }
        sessionId = null;
        allSteps = [];
        turnCount = 0;
        seqInitialized = false;
        seqDrawnCount = 0;
        newStepIds = new Set();
        
        // Clear UI
        chatMessages.innerHTML = "";
        chatSuggest.style.display = "";
        emptyState.style.display = "";
        d3.select("#sequence-diagram").selectAll("*").remove();
        d3.select("#dag-diagram").selectAll("*").remove();
        detailContent.classList.add("hidden");
        detailEmpty.style.display = "";
        
        // Reset board
        renderAgentState(getEmptyState());
    });

    // =========================================================================
    //  Helpers
    // =========================================================================
    function getEmptyState() {
        return { hypothesis: null, todo: null, rubric: null, systems: [] };
    }

    function getLastState() {
        if (allSteps.length > 0) return allSteps[allSteps.length - 1].stateSnapshot;
        return getEmptyState();
    }

    // =========================================================================
    //  View switching
    // =========================================================================
    function switchView() {
        if (allSteps.length === 0) return;

        if (currentView === "sequence") {
            dagContainer.classList.add("hidden");
            seqContainer.classList.remove("hidden");
            if (seqDrawnCount < allSteps.length) {
                seqEnsureScaffolding();
                seqResize();
                var missing = allSteps.slice(seqDrawnCount);
                missing.forEach(function (step, i) {
                    seqDrawStep(step, seqDrawnCount + i, false);
                });
                seqDrawnCount = allSteps.length;
            }
        } else {
            seqContainer.classList.add("hidden");
            dagContainer.classList.remove("hidden");
            renderDAG(allSteps, new Set());
        }
    }

    // =========================================================================
    //  Submit prompt
    // =========================================================================
    function submitPrompt(text) {
        text = (text || "").trim();
        if (!text) return;

        promptInput.value = "";
        sendBtn.disabled = true;
        chatSuggest.style.display = "none";
        emptyState.style.display = "none";

        if (turnCount > 0) {
            var sep = document.createElement("div");
            sep.className = "chat-turn-sep";
            sep.textContent = "Turn " + (turnCount + 1);
            chatMessages.appendChild(sep);
        }

        addUserBubble(text);
        var typing = addTypingIndicator();

        fetch("/api/run", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ prompt: text, session_id: sessionId }),
        })
        .then(function (res) { return res.json(); })
        .then(function (data) {
            typing.remove();
            if (data.error) {
                addAssistantBubble("Error: " + data.error);
                return;
            }

            sessionId = data.session_id;
            var incomingSteps = data.steps;
            turnCount++;

            newStepIds = new Set();
            incomingSteps.forEach(function (s) { newStepIds.add(s.step_number); });

            // Process state snapshots incrementally
            // We need the previous state to build upon
            var previousState = getLastState();
            
            incomingSteps.forEach(function(step) {
                // Determine lanes & semantic type
                enrichStepMetadata(step);
                
                // Calculate state
                step.stateSnapshot = calculateNextState(previousState, step);
                previousState = step.stateSnapshot;
            });

            allSteps = allSteps.concat(incomingSteps);

            addChatItemsForSteps(incomingSteps);
            appendNewSteps(incomingSteps);
        })
        .catch(function (err) {
            typing.remove();
            addAssistantBubble("Request failed: " + err.message);
        })
        .finally(function () {
            sendBtn.disabled = false;
            promptInput.focus();
        });
    }

    // =========================================================================
    //  Agent State Logic
    // =========================================================================
    
    function enrichStepMetadata(step) {
        // Assign visual lanes based on tool type
        if (step.type === "function_call" || step.type === "tool_result") {
            var fnName = step.data.function || "";
            if (META_TOOLS.has(fnName)) {
                // Meta tools go to Control Plane
                if (step.type === "function_call") step.to = "control"; 
                if (step.type === "tool_result")   step.from = "control";
                step.visualType = "meta_call"; 
            } else {
                // World tools go to World
                if (step.type === "function_call") step.to = "world";
                if (step.type === "tool_result")   step.from = "world";
                step.visualType = "function_call";
            }
        } else {
            step.visualType = step.type;
        }
    }

    function calculateNextState(prevState, step) {
        // Deep copy previous state
        var newState = JSON.parse(JSON.stringify(prevState));
        
        if (step.type === "function_call") {
            var d = step.data || {};
            var fn = d.function;
            var args = d.args || {};
            
            if (fn === "update_hypothesis") {
                newState.hypothesis = args;
            } else if (fn === "update_todo_list") {
                newState.todo = args.tasks;
            } else if (fn === "update_rubric") {
                newState.rubric = args.items;
            } else if (fn === "register_system") {
                var exists = newState.systems.some(function(s) { 
                    return s.system_name === args.system_name; 
                });
                if (!exists) {
                    newState.systems.push(args);
                }
            }
        }
        return newState;
    }

    function renderAgentState(state) {
        if (!state) state = getEmptyState();

        // Hypothesis
        if (state.hypothesis) {
            var h = state.hypothesis;
            var html = "<strong>Hypothesis:</strong> " + (h.hypothesis || "") + "<br><br>";
            if (h.evidence && h.evidence.length) {
                html += "<strong>Evidence:</strong><ul>" + 
                    h.evidence.map(function(e){ return "<li>" + e + "</li>"; }).join("") + 
                    "</ul>";
            }
            boardHypothesis.innerHTML = html;
            boardHypothesis.classList.remove("empty");
        } else {
            boardHypothesis.textContent = "No hypothesis yet.";
            boardHypothesis.classList.add("empty");
        }

        // To-Do
        if (state.todo && state.todo.length) {
            var html = state.todo.map(function(t) {
                return `<div class="todo-item">
                    <div class="status-icon status-${t.status}"></div>
                    <div>${t.task}</div>
                </div>`;
            }).join("");
            boardTodo.innerHTML = html;
            boardTodo.classList.remove("empty");
        } else {
            boardTodo.textContent = "No tasks yet.";
            boardTodo.classList.add("empty");
        }

        // Rubric
        if (state.rubric && state.rubric.length) {
            var html = state.rubric.map(function(r) {
                return `<div class="rubric-item">
                    <div class="status-icon status-${r.status}"></div>
                    <div>
                        <div>${r.criteria}</div>
                        <div class="status-${r.status}" style="font-size:0.7em; text-transform:uppercase;">${r.status}</div>
                    </div>
                </div>`;
            }).join("");
            boardRubric.innerHTML = html;
            boardRubric.classList.remove("empty");
        } else {
            boardRubric.textContent = "No rubric set.";
            boardRubric.classList.add("empty");
        }

        // Systems
        if (state.systems && state.systems.length) {
            var html = state.systems.map(function(s) {
                return `<div>
                    <div class="system-tag">${s.system_name}</div>
                    <div class="system-desc">${s.description}</div>
                </div>`;
            }).join("<hr style='border:0; border-top:1px solid #333; margin:8px 0;'>");
            boardSystems.innerHTML = html;
            boardSystems.classList.remove("empty");
        } else {
            boardSystems.textContent = "No systems registered.";
            boardSystems.classList.add("empty");
        }
    }

    // =========================================================================
    //  Append new steps to whichever diagram is visible
    // =========================================================================
    function appendNewSteps(incomingSteps) {
        if (currentView === "sequence") {
            seqAppend(incomingSteps);
        } else {
            renderDAG(allSteps, newStepIds);
        }
    }

    // =========================================================================
    //  Chat bubbles
    // =========================================================================
    function addUserBubble(text) {
        var el = document.createElement("div");
        el.className = "chat-bubble user";
        el.textContent = text;
        chatMessages.appendChild(el);
        scrollChat();
    }

    function addAssistantBubble(text) {
        var el = document.createElement("div");
        el.className = "chat-bubble assistant";
        var label = document.createElement("div");
        label.className = "bubble-label";
        label.textContent = "Gemini";
        el.appendChild(label);
        var body = document.createElement("div");
        body.textContent = text;
        el.appendChild(body);
        chatMessages.appendChild(el);
        scrollChat();
    }

    function addModelResponseCard(step) {
        var d = step.data || {};
        var card = document.createElement("div");
        card.className = "chat-model-card";

        var header = document.createElement("div");
        header.className = "model-card-header";
        header.innerHTML = `
            <div class="model-icon">P</div>
            <div class="model-card-info">
                <div class="model-card-title">Agent Plan</div>
                <div class="model-card-subtitle">Preparing to call ${d.function_calls ? d.function_calls.length : 0} tool(s)</div>
            </div>
        `;
        card.appendChild(header);

        if (d.thought) {
            var rationale = document.createElement("details");
            rationale.className = "model-rationale";
            var summary = document.createElement("summary");
            summary.textContent = "View Rationale";
            rationale.appendChild(summary);
            var content = document.createElement("div");
            content.className = "rationale-content";
            content.textContent = d.thought;
            rationale.appendChild(content);
            card.appendChild(rationale);
        }

        header.addEventListener("click", function () { showDetail(step); });
        chatMessages.appendChild(card);
        scrollChat();
    }

    function addToolCallCard(step) {
        var d = step.data || {};
        var card = document.createElement("div");
        card.className = "chat-tool-card";

        var header = document.createElement("div");
        header.className = "tool-card-header";

        var isMeta = META_TOOLS.has(d.function);
        var iconChar = isMeta ? "M" : "fn";
        var iconClass = isMeta ? "tool-icon meta" : "tool-icon call";

        var icon = document.createElement("div");
        icon.className = iconClass;
        icon.textContent = iconChar;
        header.appendChild(icon);

        var info = document.createElement("div");
        var nameEl = document.createElement("div");
        nameEl.className = "tool-card-name";
        nameEl.textContent = d.function || "unknown";
        info.appendChild(nameEl);
        var detail = document.createElement("div");
        detail.className = "tool-card-detail";
        detail.textContent = "Called with " + Object.keys(d.args || {}).length + " arg(s)";
        info.appendChild(detail);
        header.appendChild(info);
        card.appendChild(header);

        var body = document.createElement("div");
        body.className = "tool-card-body";
        body.textContent = formatArgs(d.args || {});
        card.appendChild(body);

        header.addEventListener("click", function () { showDetail(step); });
        chatMessages.appendChild(card);
        scrollChat();
    }

    function addToolResultCard(step) {
        var d = step.data || {};
        var card = document.createElement("div");
        card.className = "chat-tool-card";

        var header = document.createElement("div");
        header.className = "tool-card-header";

        var isMeta = META_TOOLS.has(d.function);
        var iconChar = "R";
        var iconClass = isMeta ? "tool-icon meta-res" : "tool-icon result";

        var icon = document.createElement("div");
        icon.className = iconClass;
        icon.textContent = iconChar;
        header.appendChild(icon);

        var info = document.createElement("div");
        var nameEl = document.createElement("div");
        nameEl.className = "tool-card-name";
        nameEl.textContent = (d.function || "result") + " returned";
        info.appendChild(nameEl);
        var detail = document.createElement("div");
        detail.className = "tool-card-detail";
        var result = d.result || {};
        if (result.error) detail.textContent = "Error";
        else if (result.count !== undefined) detail.textContent = result.count + " result(s)";
        else if (result.status) detail.textContent = result.status;
        else detail.textContent = Object.keys(result).length + " field(s)";
        info.appendChild(detail);
        header.appendChild(info);
        card.appendChild(header);

        var body = document.createElement("div");
        body.className = "tool-card-body";
        body.textContent = JSON.stringify(d.result, null, 2);
        card.appendChild(body);

        header.addEventListener("click", function () { showDetail(step); });
        chatMessages.appendChild(card);
        scrollChat();
    }

    function addTypingIndicator() {
        var el = document.createElement("div");
        el.className = "chat-typing";
        for (var i = 0; i < 3; i++) {
            var dot = document.createElement("div");
            dot.className = "dot";
            el.appendChild(dot);
        }
        chatMessages.appendChild(el);
        scrollChat();
        return el;
    }

    function scrollChat() { chatMessages.scrollTop = chatMessages.scrollHeight; }

    function formatArgs(args) {
        return Object.entries(args).map(function (kv) {
            return kv[0] + ": " + JSON.stringify(kv[1]);
        }).join("\n");
    }

    function addChatItemsForSteps(steps) {
        steps.forEach(function (step) {
            switch (step.type) {
                case "model_response": addModelResponseCard(step); break;
                case "function_call":  addToolCallCard(step); break;
                case "tool_result":    addToolResultCard(step); break;
                case "final_response":
                    if (step.from === "backend" && step.to === "user")
                        addAssistantBubble(step.data.text || "(empty response)");
                    break;
                case "error":
                    addAssistantBubble("Error: " + (step.data.error || "Unknown error"));
                    break;
            }
        });
    }

    // =========================================================================
    //  Detail panel
    // =========================================================================
    function showDetail(step) {
        // Use visual type for color
        var color = TYPE_COLORS[step.visualType] || TYPE_COLORS[step.type] || "#4285f4";

        // Show content, hide empty state
        detailEmpty.style.display = "none";
        detailContent.classList.remove("hidden");

        // Badge
        detailBadge.textContent = step.step_number;
        detailBadge.style.background = color + "33";
        detailBadge.style.color = color;
        detailBadge.style.border = "2px solid " + color;

        // Title
        detailTitle.textContent = step.label;
        detailTitle.style.color = color;

        // Meta tags
        detailMeta.innerHTML = "";
        
        // From/To lanes
        [step.from, step.to].forEach(function(l, i) {
            if (i === 1) {
                var arrow = document.createElement("span");
                arrow.className = "detail-meta-tag";
                arrow.textContent = "\u2192";
                arrow.style.color = "#555";
                detailMeta.appendChild(arrow);
            }
            var tag = document.createElement("span");
            tag.className = "detail-meta-tag";
            tag.textContent = l;
            // Try to find lane color
            var laneObj = LANES.find(function(x){ return x.id === l; });
            var c = laneObj ? laneObj.color : "#aaa";
            tag.style.background = c + "18";
            tag.style.color = c;
            tag.style.border = "1px solid " + c + "44";
            detailMeta.appendChild(tag);
        });

        // Type tag
        var typeTag = document.createElement("span");
        typeTag.className = "detail-meta-tag";
        typeTag.textContent = step.visualType || step.type;
        typeTag.style.background = color + "22";
        typeTag.style.color = color;
        detailMeta.appendChild(typeTag);

        var timeTag = document.createElement("span");
        timeTag.className = "detail-meta-tag";
        timeTag.textContent = step.timestamp_ms + "ms";
        timeTag.style.color = "#555";
        detailMeta.appendChild(timeTag);

        // JSON data
        detailJson.textContent = JSON.stringify(step.data, null, 2);

        // Update Board State based on this step (Time Travel)
        if (step.stateSnapshot) {
            renderAgentState(step.stateSnapshot);
        }
        
        // Switch to details tab automatically if in board view?
        // Maybe optional. User might want to click through steps and see board update.
        // Let's keep the user on their current tab.
    }

    function truncate(str, max) {
        return str.length > max ? str.slice(0, max - 1) + "\u2026" : str;
    }

    // =========================================================================
    //  SEQUENCE DIAGRAM — incremental
    // =========================================================================
    var SEQ = {
        LANE_SPACING: 160, HEADER_Y: 40, STEP_START_Y: 90, STEP_SPACING: 60,
        MARGIN: { left: 50, right: 50, top: 16, bottom: 30 },
        ARROW_DUR: 300, PACKET_DUR: 350,
    };

    function seqEnsureScaffolding() {
        if (seqInitialized) return;

        var svg = d3.select("#sequence-diagram");
        svg.selectAll("*").remove();

        var svgW = SEQ.MARGIN.left + (LANES.length - 1) * SEQ.LANE_SPACING + SEQ.MARGIN.right;
        svg.attr("width", svgW);

        // Defs (arrowhead markers)
        var defs = svg.append("defs").attr("class", "seq-defs");
        Object.entries(TYPE_COLORS).forEach(function (entry) {
            defs.append("marker").attr("id", "seq-arrow-" + entry[0])
                .attr("viewBox", "0 0 10 10").attr("refX", 9).attr("refY", 5)
                .attr("markerWidth", 8).attr("markerHeight", 8).attr("orient", "auto")
                .append("path").attr("d", "M 0 0 L 10 5 L 0 10 z").attr("fill", entry[1]);
        });

        // Lane positions
        LANES.forEach(function (l, i) { seqLaneX[l.id] = SEQ.MARGIN.left + i * SEQ.LANE_SPACING; });

        // Headers
        var headers = svg.append("g").attr("class", "seq-headers")
            .selectAll(".lane-header").data(LANES).enter().append("g")
            .attr("class", "lane-header")
            .attr("transform", function (d) { return "translate(" + seqLaneX[d.id] + "," + (SEQ.MARGIN.top + SEQ.HEADER_Y) + ")"; });
        headers.append("circle").attr("r", 20)
            .attr("fill", function (d) { return d.color + "22"; })
            .attr("stroke", function (d) { return d.color; });
        headers.append("text").attr("text-anchor", "middle").attr("dy", "0.35em")
            .text(function (d) { return d.label; });

        // Lifelines
        var lifeG = svg.append("g").attr("class", "seq-lifelines");
        LANES.forEach(function (l) {
            lifeG.append("line").attr("class", "lifeline")
                .attr("data-lane", l.id)
                .attr("x1", seqLaneX[l.id]).attr("y1", SEQ.MARGIN.top + SEQ.HEADER_Y + 26)
                .attr("x2", seqLaneX[l.id]).attr("y2", SEQ.MARGIN.top + SEQ.HEADER_Y + 26)
                .attr("stroke", l.color);
        });

        // Group for step elements
        svg.append("g").attr("class", "seq-steps");

        seqInitialized = true;
    }

    function seqResize() {
        var total = allSteps.length;
        var svgH = SEQ.MARGIN.top + SEQ.STEP_START_Y + total * SEQ.STEP_SPACING + SEQ.MARGIN.bottom;
        var svg = d3.select("#sequence-diagram");
        svg.attr("height", svgH);

        // Extend lifelines
        svg.selectAll(".seq-lifelines .lifeline")
            .transition().duration(200)
            .attr("y2", svgH - SEQ.MARGIN.bottom);
    }

    function seqAppend(incomingSteps) {
        seqEnsureScaffolding();
        seqResize();

        var startIndex = seqDrawnCount;
        incomingSteps.forEach(function (step, i) {
            var globalIndex = startIndex + i;
            var delay = i * 80;
            setTimeout(function () { seqDrawStep(step, globalIndex, true); }, delay);
        });

        seqDrawnCount = allSteps.length;

        // Scroll to bottom after animation finishes
        var vizScroll = document.getElementById("viz-scroll");
        setTimeout(function () { vizScroll.scrollTop = vizScroll.scrollHeight; },
            incomingSteps.length * 80 + 400);
    }

    function seqDrawStep(step, index, animate) {
        var svg = d3.select("#sequence-diagram");
        var stepsG = svg.select(".seq-steps");

        var y = SEQ.MARGIN.top + SEQ.STEP_START_Y + index * SEQ.STEP_SPACING;
        
        // Use dynamically assigned 'from'/'to' which might be Control Plane or World
        var fromX = seqLaneX[step.from], toX = seqLaneX[step.to];
        var color = TYPE_COLORS[step.visualType] || TYPE_COLORS[step.type] || "#888";
        
        if (fromX === undefined || toX === undefined) return;

        var g = stepsG.append("g")
            .attr("class", "step-group")
            .attr("data-step", step.step_number)
            .on("click", function () { showDetail(step); });

        if (animate) {
            g.style("opacity", 0).transition().duration(150).style("opacity", 1);
        }

        // Badge
        var bx = Math.min(fromX, toX) - 18;
        g.append("circle").attr("cx", bx).attr("cy", y).attr("r", 9)
            .attr("fill", color + "33").attr("stroke", color).attr("stroke-width", 1);
        g.append("text").attr("class", "step-number-badge")
            .attr("x", bx).attr("y", y).attr("text-anchor", "middle")
            .attr("dy", "0.35em").attr("fill", color).text(step.step_number);

        var self = fromX === toX;
        if (self) {
            var p = "M " + fromX + " " + (y - 4) + " C " + (fromX + 45) + " " + (y - 18) +
                    ", " + (fromX + 45) + " " + (y + 18) + ", " + fromX + " " + (y + 4);
            var arrowPath = g.append("path").attr("class", "step-arrow").attr("d", p)
                .attr("stroke", color).attr("marker-end", "url(#seq-arrow-" + step.visualType + ")"); // visualType
            if (animate) {
                var len = arrowPath.node().getTotalLength();
                arrowPath.attr("stroke-dasharray", len).attr("stroke-dashoffset", len)
                    .transition().duration(SEQ.ARROW_DUR).attr("stroke-dashoffset", 0);
            }
        } else {
            var arrow = g.append("line").attr("class", "step-arrow")
                .attr("x1", fromX).attr("y1", y)
                .attr("x2", animate ? fromX : toX).attr("y2", y)
                .attr("stroke", color).attr("marker-end", "url(#seq-arrow-" + step.visualType + ")"); // visualType

            if (animate) {
                arrow.transition().duration(SEQ.ARROW_DUR).attr("x2", toX).on("end", function () {
                    svg.select(".seq-steps").append("circle").attr("class", "data-packet")
                        .attr("cx", fromX).attr("cy", y).attr("r", 3).attr("fill", color)
                        .style("color", color)
                        .transition().duration(SEQ.PACKET_DUR).attr("cx", toX)
                        .transition().duration(100).style("opacity", 0).remove();
                    svg.select(".seq-steps").append("circle").attr("class", "pulse-ring")
                        .attr("cx", toX).attr("cy", y).attr("r", 7)
                        .attr("fill", "none").attr("stroke", color).attr("stroke-width", 2);
                });
            }
        }

        // Label
        var mx = self ? fromX + 50 : (fromX + toX) / 2;
        var labelEl = g.append("text").attr("class", "step-label").attr("x", mx).attr("y", y - 9)
            .attr("text-anchor", "middle").attr("fill", color).text(truncate(step.label, 26));
        if (animate) {
            labelEl.style("opacity", 0).transition().delay(SEQ.ARROW_DUR / 2).duration(150).style("opacity", 1);
        }

        // Timestamp
        var tsEl = g.append("text").attr("class", "step-label")
            .attr("x", Math.max(fromX, toX) + 24).attr("y", y + 4)
            .attr("font-size", "8px").attr("fill", "#444").text(step.timestamp_ms + "ms");
        if (animate) {
            tsEl.style("opacity", 0).transition().delay(SEQ.ARROW_DUR).duration(150).style("opacity", 1);
        }
    }

    // =========================================================================
    //  DAG VIEW
    // =========================================================================
    var DAG = {
        NODE_W: 170, NODE_H: 50,
        LAYER_GAP_Y: 80,
        SIBLING_GAP_X: 26,
        MARGIN: { top: 30, bottom: 30, left: 30, right: 30 },
    };

    function buildDAGGraph(steps) {
        var nodes = steps.map(function (s) {
            return { id: s.step_number, step: s, label: s.label, type: s.type,
                     from: s.from, to: s.to, layer: 0, col: 0, x: 0, y: 0 };
        });

        var edges = [];
        var i = 0;
        while (i < nodes.length) {
            var node = nodes[i];
            if (node.step.type === "model_response" && node.step.data.function_calls) {
                var numCalls = node.step.data.function_calls.length;
                if (i > 0) edges.push({ source: nodes[i - 1].id, target: node.id });
                var pairStart = i + 1;
                var pairEnd = pairStart + numCalls * 2;
                for (var p = pairStart; p < pairEnd && p < nodes.length; p += 2) {
                    edges.push({ source: node.id, target: nodes[p].id });
                    if (p + 1 < nodes.length) edges.push({ source: nodes[p].id, target: nodes[p + 1].id });
                    if (p + 1 < nodes.length && pairEnd < nodes.length) {
                        edges.push({ source: nodes[p + 1].id, target: nodes[pairEnd].id });
                    }
                }
                i = pairEnd;
                continue;
            }
            if (i > 0 && !edges.some(function (e) { return e.target === node.id; })) {
                edges.push({ source: nodes[i - 1].id, target: node.id });
            }
            i++;
        }

        var byId = {};
        nodes.forEach(function (n) { byId[n.id] = n; });
        var inEdges = {};
        nodes.forEach(function (n) { inEdges[n.id] = []; });
        edges.forEach(function (e) { inEdges[e.target].push(e.source); });

        var visited = {}, order = [];
        function topo(id) {
            if (visited[id]) return;
            visited[id] = true;
            inEdges[id].forEach(function (s) { topo(s); });
            order.push(id);
        }
        nodes.forEach(function (n) { topo(n.id); });
        order.forEach(function (id) {
            var parents = inEdges[id];
            byId[id].layer = parents.length === 0 ? 0 :
                Math.max.apply(null, parents.map(function (p) { return byId[p].layer; })) + 1;
        });

        var layers = {};
        nodes.forEach(function (n) {
            if (!layers[n.layer]) layers[n.layer] = [];
            layers[n.layer].push(n);
        });
        Object.values(layers).forEach(function (ln) {
            ln.forEach(function (n, ci) { n.col = ci; });
        });

        return { nodes: nodes, edges: edges, layers: layers, byId: byId };
    }

    function renderDAG(steps, animateIds) {
        d3.select("#dag-diagram").selectAll("*").remove();

        var graph = buildDAGGraph(steps);
        var nodes = graph.nodes, edges = graph.edges, layers = graph.layers, byId = graph.byId;

        var numLayers = Math.max.apply(null, nodes.map(function (n) { return n.layer; })) + 1;
        var maxCols = 1;
        Object.values(layers).forEach(function (l) { maxCols = Math.max(maxCols, l.length); });

        var totalW = DAG.MARGIN.left + maxCols * (DAG.NODE_W + DAG.SIBLING_GAP_X) - DAG.SIBLING_GAP_X + DAG.MARGIN.right;
        var totalH = DAG.MARGIN.top + numLayers * (DAG.NODE_H + DAG.LAYER_GAP_Y) - DAG.LAYER_GAP_Y + DAG.MARGIN.bottom;
        var canvasW = Math.max(totalW, 360);

        var svg = d3.select("#dag-diagram").attr("width", canvasW).attr("height", totalH);

        var defs = svg.append("defs");
        Object.entries(TYPE_COLORS).forEach(function (entry) {
            defs.append("marker").attr("id", "dag-arrow-" + entry[0])
                .attr("viewBox", "0 0 10 10").attr("refX", 10).attr("refY", 5)
                .attr("markerWidth", 7).attr("markerHeight", 7).attr("orient", "auto")
                .append("path").attr("d", "M 0 1 L 10 5 L 0 9 z").attr("fill", entry[1]);
        });
        defs.append("marker").attr("id", "dag-arrow-generic")
            .attr("viewBox", "0 0 10 10").attr("refX", 10).attr("refY", 5)
            .attr("markerWidth", 7).attr("markerHeight", 7).attr("orient", "auto")
            .append("path").attr("d", "M 0 1 L 10 5 L 0 9 z").attr("fill", "#666");

        // Positions
        nodes.forEach(function (n) {
            var ln = layers[n.layer];
            var layerW = ln.length * (DAG.NODE_W + DAG.SIBLING_GAP_X) - DAG.SIBLING_GAP_X;
            var startX = (canvasW - layerW) / 2;
            n.x = startX + n.col * (DAG.NODE_W + DAG.SIBLING_GAP_X);
            n.y = DAG.MARGIN.top + n.layer * (DAG.NODE_H + DAG.LAYER_GAP_Y);
        });

        // Edges
        var edgeGroup = svg.append("g");
        var newEdgeIndex = 0;
        edges.forEach(function (e) {
            var src = byId[e.source], tgt = byId[e.target];
            if (!src || !tgt) return;
            var x1 = src.x + DAG.NODE_W / 2, y1 = src.y + DAG.NODE_H;
            var x2 = tgt.x + DAG.NODE_W / 2, y2 = tgt.y;
            var midY = (y1 + y2) / 2;
            var pathD = "M " + x1 + " " + y1 + " C " + x1 + " " + midY + ", " + x2 + " " + midY + ", " + x2 + " " + y2;
            
            var visualType = src.step.visualType || src.step.type;
            var edgeColor = TYPE_COLORS[visualType] || "#555";
            var markerType = TYPE_COLORS[visualType] ? visualType : "generic";

            var isNew = animateIds.has(src.id) || animateIds.has(tgt.id);

            var path = edgeGroup.append("path").attr("class", "dag-edge").attr("d", pathD)
                .attr("stroke", edgeColor).attr("marker-end", "url(#dag-arrow-" + markerType + ")");

            if (isNew) {
                var totalLen = path.node().getTotalLength();
                var idx = newEdgeIndex++;
                path.attr("stroke-dasharray", totalLen).attr("stroke-dashoffset", totalLen)
                    .transition().delay(idx * 60 + 150).duration(300).attr("stroke-dashoffset", 0);

                setTimeout(function () {
                    svg.append("circle").attr("class", "dag-edge-packet")
                        .attr("r", 3).attr("fill", edgeColor).style("color", edgeColor)
                        .attr("cx", x1).attr("cy", y1)
                        .transition().duration(400)
                        .attrTween("cx", function () { return function (t) { return path.node().getPointAtLength(t * totalLen).x; }; })
                        .attrTween("cy", function () { return function (t) { return path.node().getPointAtLength(t * totalLen).y; }; })
                        .transition().duration(80).style("opacity", 0).remove();
                }, idx * 60 + 450);
            }
        });

        // Nodes
        var nodeGroup = svg.append("g");
        var newNodeIndex = 0;
        nodes.forEach(function (n) {
            var visualType = n.step.visualType || n.step.type;
            var color = TYPE_COLORS[visualType] || "#555";
            var isNew = animateIds.has(n.id);

            var g = nodeGroup.append("g")
                .attr("class", "dag-node")
                .attr("data-step", n.step.step_number)
                .attr("transform", "translate(" + n.x + "," + n.y + ")")
                .on("click", function () { showDetail(n.step); });

            if (isNew) {
                var idx = newNodeIndex++;
                g.style("opacity", 0).transition().delay(idx * 60).duration(200).style("opacity", 1);
            }

            g.append("rect").attr("width", DAG.NODE_W).attr("height", DAG.NODE_H)
                .attr("fill", color + "18").attr("stroke", color);
            g.append("circle").attr("cx", 16).attr("cy", DAG.NODE_H / 2).attr("r", 10)
                .attr("fill", color + "44").attr("stroke", color).attr("stroke-width", 1.5);
            g.append("text").attr("x", 16).attr("y", DAG.NODE_H / 2)
                .attr("text-anchor", "middle").attr("dy", "0.35em")
                .attr("fill", color).attr("font-size", "9px").attr("font-weight", "700")
                .text(n.step.step_number);
            g.append("text").attr("class", "node-sublabel").attr("x", 32).attr("y", 15)
                .text(n.step.from + " \u2192 " + n.step.to);
            g.append("text").attr("class", "node-label").attr("x", 32).attr("y", 31)
                .text(truncate(n.step.label, 18));
            g.append("text").attr("class", "node-sublabel").attr("x", 32).attr("y", 44)
                .text(n.step.timestamp_ms + "ms");
        });

        if (animateIds.size > 0) {
            var vizScroll = document.getElementById("viz-scroll");
            setTimeout(function () { vizScroll.scrollTop = vizScroll.scrollHeight; },
                newNodeIndex * 60 + 400);
        }
    }

})();
