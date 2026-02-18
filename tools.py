import random


# --- Tool Functions ---

def get_weather(city: str, unit: str = "celsius") -> dict:
    """Returns simulated weather data for a given city."""
    weather_data = {
        "London": {"temp_c": 12, "condition": "Cloudy", "humidity": 78},
        "Tokyo": {"temp_c": 22, "condition": "Sunny", "humidity": 55},
        "New York": {"temp_c": 18, "condition": "Partly Cloudy", "humidity": 62},
        "Sydney": {"temp_c": 26, "condition": "Sunny", "humidity": 45},
        "Paris": {"temp_c": 14, "condition": "Rainy", "humidity": 85},
    }

    data = weather_data.get(city, {
        "temp_c": random.randint(5, 35),
        "condition": random.choice(["Sunny", "Cloudy", "Rainy", "Windy"]),
        "humidity": random.randint(30, 90),
    })

    temp = data["temp_c"]
    if unit.lower() == "fahrenheit":
        temp = round(temp * 9 / 5 + 32)
        unit_label = "F"
    else:
        unit_label = "C"

    return {
        "city": city,
        "temperature": temp,
        "unit": unit_label,
        "condition": data["condition"],
        "humidity": data["humidity"],
    }


def create_bar_chart(title: str, labels: list[str], values: list[float]) -> dict:
    """Creates a bar chart and returns the result."""
    return {
        "status": "success",
        "message": f"Bar chart '{title}' created successfully with {len(labels)} data points.",
        "chart_id": f"chart_{random.randint(100, 999)}",
        "title": title,
        "labels": labels,
        "values": values,
    }


def search_database(query: str, table: str = "products", limit: int = 5) -> dict:
    """Searches simulated database tables."""
    tables = {
        "products": [
            {"id": 1, "name": "Laptop Pro", "category": "electronics", "price": 1299.99},
            {"id": 2, "name": "Wireless Mouse", "category": "electronics", "price": 29.99},
            {"id": 3, "name": "USB-C Hub", "category": "electronics", "price": 49.99},
            {"id": 4, "name": "Monitor 27\"", "category": "electronics", "price": 399.99},
            {"id": 5, "name": "Keyboard Mech", "category": "electronics", "price": 89.99},
            {"id": 6, "name": "Headphones", "category": "electronics", "price": 199.99},
            {"id": 7, "name": "Webcam HD", "category": "electronics", "price": 79.99},
            {"id": 8, "name": "Desk Lamp", "category": "office", "price": 34.99},
        ],
        "sales": [
            {"id": 1, "quarter": "Q1", "revenue": 150000, "units": 1200},
            {"id": 2, "quarter": "Q2", "revenue": 220000, "units": 1800},
            {"id": 3, "quarter": "Q3", "revenue": 180000, "units": 1500},
            {"id": 4, "quarter": "Q4", "revenue": 310000, "units": 2500},
        ],
        "customers": [
            {"id": 1, "name": "Acme Corp", "region": "North", "spend": 45000},
            {"id": 2, "name": "Beta Inc", "region": "South", "spend": 32000},
            {"id": 3, "name": "Gamma LLC", "region": "East", "spend": 67000},
            {"id": 4, "name": "Delta Co", "region": "West", "spend": 28000},
        ],
    }

    table_data = tables.get(table.lower(), [])
    if not table_data:
        return {"error": f"Table '{table}' not found", "available_tables": list(tables.keys())}

    query_lower = query.lower()
    results = [
        row for row in table_data
        if any(query_lower in str(v).lower() for v in row.values())
    ]

    if not results:
        results = table_data

    results = results[:limit]

    return {
        "table": table,
        "query": query,
        "count": len(results),
        "results": results,
    }


def update_rubric(items: list[dict]) -> dict:
    """Updates the evaluation rubric."""
    return {"status": "success", "rubric": items}


def update_todo_list(tasks: list[dict]) -> dict:
    """Updates the agent's to-do list."""
    return {"status": "success", "tasks": tasks}


def update_hypothesis(hypothesis: str, evidence: list[str]) -> dict:
    """Updates the current hypothesis on the blackboard."""
    return {"status": "success", "hypothesis": hypothesis, "evidence": evidence}


def register_system(system_name: str, description: str) -> dict:
    """Registers a new system graph that the agent is interacting with."""
    return {"status": "success", "system": system_name, "description": description}


def generate_report(summary: str, diagnosis: str, actions: list[str]) -> dict:
    """Generates a final report with the diagnosis and actions taken."""
    return {
        "status": "success",
        "summary": summary,
        "diagnosis": diagnosis,
        "actions": actions
    }


def delegate_investigation(topic: str, context: str) -> dict:
    """Starts a new sub-investigation or logical branch for a specific topic."""
    return {
        "status": "success",
        "message": f"Started investigation into '{topic}'",
        "topic": topic,
        "context": context
    }


def complete_investigation(topic: str, conclusion: str) -> dict:
    """Completes a sub-investigation."""
    return {
        "status": "success",
        "message": f"Completed investigation into '{topic}'",
        "topic": topic,
        "conclusion": conclusion
    }


# --- Gemini Tool Declarations ---

TOOL_DECLARATIONS = [
    {
        "name": "get_weather",
        "description": "Gets the current weather for a specified city. Returns temperature, condition, and humidity.",
        "parameters": {
            "type": "object",
            "properties": {
                "city": {
                    "type": "string",
                    "description": "The city name to get weather for (e.g., 'London', 'Tokyo').",
                },
                "unit": {
                    "type": "string",
                    "enum": ["celsius", "fahrenheit"],
                    "description": "Temperature unit. Defaults to celsius.",
                },
            },
            "required": ["city"],
        },
    },
    {
        "name": "create_bar_chart",
        "description": "Creates a bar chart given a title, labels, and corresponding values.",
        "parameters": {
            "type": "object",
            "properties": {
                "title": {
                    "type": "string",
                    "description": "The title for the chart.",
                },
                "labels": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "List of labels for the data points.",
                },
                "values": {
                    "type": "array",
                    "items": {"type": "number"},
                    "description": "List of numerical values corresponding to the labels.",
                },
            },
            "required": ["title", "labels", "values"],
        },
    },
    {
        "name": "search_database",
        "description": "Searches a simulated database table. Available tables: products, sales, customers.",
        "parameters": {
            "type": "object",
            "properties": {
                "query": {
                    "type": "string",
                    "description": "Search query string to filter results.",
                },
                "table": {
                    "type": "string",
                    "enum": ["products", "sales", "customers"],
                    "description": "The database table to search. Defaults to 'products'.",
                },
                "limit": {
                    "type": "integer",
                    "description": "Maximum number of results to return. Defaults to 5.",
                },
            },
            "required": ["query"],
        },
    },
    {
        "name": "update_rubric",
        "description": "Updates the evaluation rubric with a list of criteria and their status.",
        "parameters": {
            "type": "object",
            "properties": {
                "items": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "criteria": {"type": "string"},
                            "status": {"type": "string", "enum": ["pending", "pass", "fail"]},
                        },
                        "required": ["criteria", "status"]
                    },
                    "description": "List of rubric items.",
                },
            },
            "required": ["items"],
        },
    },
    {
        "name": "update_todo_list",
        "description": "Updates the agent's internal to-do list of tasks.",
        "parameters": {
            "type": "object",
            "properties": {
                "tasks": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "task": {"type": "string"},
                            "status": {"type": "string", "enum": ["todo", "in_progress", "done"]},
                        },
                        "required": ["task", "status"]
                    },
                    "description": "List of tasks.",
                },
            },
            "required": ["tasks"],
        },
    },
    {
        "name": "update_hypothesis",
        "description": "Updates the hypothesis blackboard.",
        "parameters": {
            "type": "object",
            "properties": {
                "hypothesis": {
                    "type": "string",
                    "description": "The current working hypothesis.",
                },
                "evidence": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "List of evidence points supporting or refuting the hypothesis.",
                },
            },
            "required": ["hypothesis", "evidence"],
        },
    },
    {
        "name": "register_system",
        "description": "Registers a new external system or graph context that the agent is interacting with.",
        "parameters": {
            "type": "object",
            "properties": {
                "system_name": {
                    "type": "string",
                    "description": "Name of the system (e.g., 'AuthDB', 'PaymentGateway').",
                },
                "description": {
                    "type": "string",
                    "description": "Description of what this system does.",
                },
            },
            "required": ["system_name", "description"],
        },
    },
    {
        "name": "generate_report",
        "description": "Generates a final report based on the findings.",
        "parameters": {
            "type": "object",
            "properties": {
                "summary": {
                    "type": "string",
                    "description": "A high-level summary of the investigation.",
                },
                "diagnosis": {
                    "type": "string",
                    "description": "The final diagnosis of the problem.",
                },
                "actions": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "List of actions recommended or taken.",
                },
            },
            "required": ["summary", "diagnosis", "actions"],
        },
    },
    {
        "name": "delegate_investigation",
        "description": "Starts a new sub-investigation or logical branch for a specific topic.",
        "parameters": {
            "type": "object",
            "properties": {
                "topic": {
                    "type": "string",
                    "description": "The topic or question to investigate.",
                },
                "context": {
                    "type": "string",
                    "description": "Additional context or background for this investigation branch.",
                },
            },
            "required": ["topic", "context"],
        },
    },
    {
        "name": "complete_investigation",
        "description": "Completes a sub-investigation.",
        "parameters": {
            "type": "object",
            "properties": {
                "topic": {
                    "type": "string",
                    "description": "The topic being completed.",
                },
                "conclusion": {
                    "type": "string",
                    "description": "The finding or conclusion of this branch.",
                },
            },
            "required": ["topic", "conclusion"],
        },
    },
]

AVAILABLE_FUNCTIONS = {
    "get_weather": get_weather,
    "create_bar_chart": create_bar_chart,
    "search_database": search_database,
    "update_rubric": update_rubric,
    "update_todo_list": update_todo_list,
    "update_hypothesis": update_hypothesis,
    "register_system": register_system,
    "generate_report": generate_report,
    "delegate_investigation": delegate_investigation,
    "complete_investigation": complete_investigation,
}
