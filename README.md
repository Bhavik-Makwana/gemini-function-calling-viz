# Gemini Function Calling Flow Visualizer

A web app that visualizes the entire request/response flow of Gemini API function calling. Send a prompt, watch it flow through the system as an animated sequence diagram or DAG, and follow along in a chat-style conversation panel.

## What it does

When you use Gemini's function calling feature, a lot happens behind the scenes: your prompt goes to the API, the model decides which tools to call (sometimes multiple in parallel), those tools execute and return results, and the model uses those results to form a final answer. This app makes that entire flow visible.

**Left panel** — a chat interface showing your messages, tool calls, tool results, and Gemini's responses, just like a normal conversation.

**Right panel** — an animated diagram (sequence or DAG) showing every internal step: API calls, model decisions, tool executions, and data flowing between User, Backend, Gemini, and Tools.

The conversation is multi-turn. Each message you send continues the same Gemini session, and the diagram grows to show the full trace across all turns.

### Available tools

The app includes three simulated tools that Gemini can call:

- **get_weather** — returns weather data for a city (temperature, condition, humidity)
- **create_bar_chart** — creates a chart from labels and values
- **search_database** — searches simulated tables (products, sales, customers)

## How function calling works

Gemini doesn't execute tools itself. It can only *request* that your code runs a function and sends the result back. The entire flow is an orchestration loop that your backend controls.

### The actors in the diagram

- **User** — the person typing prompts in the browser.
- **Backend** — the Python server (`gemini_runner.py`). This is the orchestrator. It manages the conversation, calls the Gemini API, executes tools locally, and feeds results back. It is not a proxy — it is the thing doing the work.
- **Gemini** — the remote LLM API. It receives conversation history and either responds with text or says "I need you to call these functions with these arguments." It never runs functions itself.
- **Tools** — the local Python functions (`get_weather`, `create_bar_chart`, `search_database`). They run inside the backend process, not on Google's servers.

### The loop, step by step

Here's what happens when you send a prompt like *"Get the weather in London and Tokyo, then chart their temperatures"*:

```
1. User -> Backend:    "Get the weather in London and Tokyo, then chart..."
2. Backend -> Gemini:  API call with the prompt + tool declarations
3. Gemini -> Backend:  "Call get_weather(city='London') and get_weather(city='Tokyo')"
                       (This is a structured response, not text. Gemini returns
                       function_call objects with names and arguments.)
4. Backend -> Tools:   Execute get_weather(city="London")
5. Tools -> Backend:   {city: "London", temperature: 12, condition: "Cloudy", ...}
6. Backend -> Tools:   Execute get_weather(city="Tokyo")
7. Tools -> Backend:   {city: "Tokyo", temperature: 22, condition: "Sunny", ...}
8. Backend -> Gemini:  Second API call — same conversation history, now including
                       the function call requests AND the function results
9. Gemini -> Backend:  "Call create_bar_chart(title='...', labels=[...], values=[...])"
10. Backend -> Tools:  Execute create_bar_chart(...)
11. Tools -> Backend:  {status: "success", chart_id: "chart_472", ...}
12. Backend -> Gemini: Third API call with the chart result appended
13. Gemini -> Backend: "Here's a summary of what I did..." (final text response)
14. Backend -> User:   Display the response
```

### Key concepts

**The backend is the orchestrator, not a proxy.** It doesn't just pass messages through. It holds the conversation state, decides when to call Gemini, executes tools, and assembles everything. Gemini only sees the conversation history your backend sends it.

**Gemini requests function calls, it doesn't execute them.** When Gemini wants to use a tool, its API response contains structured `function_call` objects with the function name and arguments. Your code is responsible for actually running those functions and sending the results back.

**Tool declarations tell Gemini what's available.** At the start, you send Gemini a schema describing each tool (name, description, parameters). This is how it knows what functions exist and what arguments they take. The declarations are defined in `tools.py` as `TOOL_DECLARATIONS`.

**Parallel tool calls.** Gemini can request multiple function calls in a single response (e.g., weather for two cities at once). The backend executes all of them, bundles the results, and sends them back in one API call.

**Chaining across rounds.** Sometimes one round of tool calls isn't enough. Gemini might need weather data before it can build a chart. So after getting the weather results, it requests another tool call. The backend loops (up to 10 rounds) until Gemini responds with plain text instead of function calls.

**Multi-turn conversation.** The backend persists the full conversation history (all user messages, model responses, function calls, and results) across turns. When you send a follow-up message, Gemini sees everything from previous turns, so it can reference earlier results.

### What the code does

`gemini_runner.py` implements this as a `while` loop:

```
while rounds < 10:
    response = call_gemini(conversation_history)
    if response has function_calls:
        execute each function
        append function calls + results to conversation_history
    else:
        it's the final text answer — break
```

Every step in this loop is captured as a structured JSON event with `type`, `from`, `to`, `label`, and `data`. These events are what the frontend visualizes as arrows in the sequence diagram and nodes in the DAG.

## Setup

### Prerequisites

- Python 3.10+
- A [Google AI API key](https://aistudio.google.com/apikey)

### Install

```bash
python -m venv .venv
source .venv/bin/activate
pip install flask google-genai
```

### Set your API key

```bash
export GOOGLE_API_KEY=your-api-key-here
```

### Run

```bash
python app.py
```

Open [http://localhost:5001](http://localhost:5001).

## Usage

Type a prompt or click one of the suggestion chips:

- "Get the weather in London and Tokyo, then create a bar chart comparing their temperatures."
- "Search the products database for electronics, then chart the top 5 by price."
- "What's the weather in New York? Also search sales data for Q1."

After the response arrives, send a follow-up message to see multi-turn tracing in action. The diagram accumulates steps across all turns.

Toggle between **Sequence** and **DAG** views using the buttons in the diagram toolbar. Click any step in either diagram to see its full JSON data.

## Project structure

```
app.py              Flask server (routes: /, /api/run, /api/reset, /api/tools)
gemini_runner.py    Function calling loop with step capture, multi-turn support
tools.py            Tool functions + Gemini declarations
static/
  index.html        Single-page app
  style.css         Styling
  app.js            D3.js visualization + chat panel
```
