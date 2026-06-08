async def add_earnings_reminder(ticker: str, earnings_date: str, note: str = "") -> dict:
    """
    Connects to Google Calendar MCP and creates an all-day earnings reminder.
    Falls back gracefully if MCP is unavailable.
    """
    try:
        from mcp import ClientSession
        from mcp.client.sse import sse_client

        MCP_URL = "https://calendarmcp.googleapis.com/mcp/v1"

        async with sse_client(MCP_URL) as (read, write):
            async with ClientSession(read, write) as session:
                await session.initialize()

                description = f"Stock Helper reminder\nTicker: {ticker}\n{note}".strip()

                result = await session.call_tool(
                    "create_event",
                    {
                        "title": f"Earnings: {ticker.upper()}",
                        "date": earnings_date,
                        "description": description,
                        "calendar": "primary",
                        "all_day": True,
                    },
                )

                event_data = result.content if hasattr(result, "content") else {}
                return {
                    "status": "created",
                    "event_id": event_data.get("id", "unknown"),
                    "link": event_data.get("htmlLink", ""),
                }

    except Exception as e:
        return {
            "status": "error",
            "message": f"Calendar MCP not available — check your Google account connection. ({type(e).__name__})",
        }
