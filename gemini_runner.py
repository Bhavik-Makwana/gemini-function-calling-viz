import time
from google import genai
from google.genai import types

from tools import AVAILABLE_FUNCTIONS, TOOL_DECLARATIONS


client = genai.Client()
tools_config = types.Tool(function_declarations=TOOL_DECLARATIONS)

SYSTEM_INSTRUCTION = """You are an intelligent SRE Assistant.
Your goal is to help users diagnose issues, visualize workflows, and solve problems.

You have access to a specific set of tools to manage your internal state and visualization:
- `update_todo_list`: Keep track of your plan.
- `update_hypothesis`: Log your current theories about the problem.
- `update_rubric`: Track the criteria for success.
- `register_system`: When you identify a new component or system, register it.
- `delegate_investigation`: Use this to start a sub-investigation or logical branch when tackling a complex sub-problem. This helps visualize the structure of your investigation.
- `complete_investigation`: Mark a sub-investigation as finished.
- `generate_report`: When you have reached a conclusion, use this to produce a final report.

Use these tools proactively. For example, when you start, initialize your To-Do list. When you gather evidence, update your hypothesis. Use branching to keep your investigation organized.
"""

config = types.GenerateContentConfig(
    tools=[tools_config],
    system_instruction=SYSTEM_INSTRUCTION,
    thinking_config=types.ThinkingConfig(
        include_thoughts=True,
        thinking_level='medium',
    )
)

MODEL = "gemini-3-flash-preview"


def run_function_calling_loop(prompt: str, contents: list | None = None, step_offset: int = 0) -> tuple[list[dict], list]:
    """Run the Gemini function calling loop.

    Args:
        prompt: The user's message.
        contents: Existing conversation contents for multi-turn. If None, starts fresh.
        step_offset: Step number offset so multi-turn steps continue numbering.

    Returns:
        (new_steps, updated_contents) — the trace steps for this turn, and the
        full contents list to persist for the next turn.
    """
    steps = []
    step_number = step_offset
    start_time = time.time()

    def elapsed_ms():
        return round((time.time() - start_time) * 1000, 1)

    def add_step(step_type, from_actor, to_actor, label, data=None):
        nonlocal step_number
        step_number += 1
        steps.append({
            "step_number": step_number,
            "type": step_type,
            "from": from_actor,
            "to": to_actor,
            "label": label,
            "data": data or {},
            "timestamp_ms": elapsed_ms(),
        })

    # Start from existing conversation or fresh
    if contents is None:
        contents = []

    # Add user message
    add_step("user_message", "user", "backend", "Send prompt", {"prompt": prompt})
    contents.append(types.Content(role="user", parts=[types.Part.from_text(text=prompt)]))

    max_rounds = 10
    for round_num in range(max_rounds):
        add_step("api_call", "backend", "gemini", f"API call (round {round_num + 1})", {
            "model": MODEL,
            "round": round_num + 1,
            "content_parts": len(contents),
        })

        try:
            response = client.models.generate_content(
                model=MODEL,
                contents=contents,
                config=config,
            )
        except Exception as e:
            add_step("error", "gemini", "backend", "API error", {"error": str(e)})
            break

        if not response.candidates or not response.candidates[0].content.parts:
            add_step("error", "gemini", "backend", "Empty response", {
                "error": "No candidates in response",
            })
            break

        parts = response.candidates[0].content.parts
        function_calls = [p for p in parts if p.function_call]
        
        # Extract reasoning
        thought_parts = [p.text for p in parts if p.thought and p.text]
        text_parts = [p.text for p in parts if not p.thought and p.text]
        all_reasoning = "\n".join(thought_parts + text_parts)

        if not function_calls:
            text = response.text if response.text else ""
            add_step("final_response", "gemini", "backend", "Final answer", {
                "text": text,
                "thought": all_reasoning 
            })
            add_step("final_response", "backend", "user", "Display result", {"text": text})
            contents.append(response.candidates[0].content)
            break

        # Model requested tool calls
        call_names = [fc.function_call.name for fc in function_calls]

        # Snapshot context for debugging
        context_snapshot = []
        for c in contents:
            c_parts = []
            for p in c.parts:
                if p.text:
                    c_parts.append({"text": p.text, "thought": getattr(p, 'thought', False)})
                elif p.function_call:
                    c_parts.append({"function_call": {"name": p.function_call.name, "args": dict(p.function_call.args)}})
                elif p.function_response:
                    c_parts.append({"function_response": {"name": p.function_response.name, "response": p.function_response.response}})
            context_snapshot.append({"role": c.role, "parts": c_parts})

        add_step("model_response", "gemini", "backend",
                 f"Plan: {', '.join(call_names)}", {
                     "thought": all_reasoning,
                     "function_calls": [
                         {"name": fc.function_call.name, "args": dict(fc.function_call.args)}
                         for fc in function_calls
                     ],
                     "context_snapshot": context_snapshot,
                 })

        contents.append(response.candidates[0].content)

        function_response_parts = []
        for fc_part in function_calls:
            fc = fc_part.function_call
            fn_name = fc.name
            fn_args = dict(fc.args)

            add_step("function_call", "backend", "tool", f"Execute {fn_name}", {
                "function": fn_name,
                "args": fn_args,
            })

            func = AVAILABLE_FUNCTIONS.get(fn_name)
            if func:
                try:
                    result = func(**fn_args)
                except Exception as e:
                    result = {"error": f"Function execution failed: {str(e)}"}
            else:
                result = {"error": f"Unknown function: {fn_name}"}

            add_step("tool_result", "tool", "backend", f"Result from {fn_name}", {
                "function": fn_name,
                "result": result,
            })

            function_response_parts.append(
                types.Part.from_function_response(name=fn_name, response=result)
            )

        contents.append(types.Content(role="user", parts=function_response_parts))

    return steps, contents
