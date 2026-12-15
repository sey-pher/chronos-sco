/// Evaluate the private preparation preview with the current reader's SCO access.
Class Chronos.SCO.SamPlan Extends %RegisteredObject
{
ClassMethod Read(policy As %String, orderId As %String = "") As %String(MAXLEN = 32000) [ Language = python ]
{
    import sys
    from pathlib import Path
    import iris

    module_dir = "/chronos-sam"
    if module_dir not in sys.path:
        sys.path.insert(0, module_dir)
    from sco_order_plan import panel_json

    return panel_json(iris.sql.exec, Path(module_dir) / "crunchco.zip", policy, orderId)
}

ClassMethod Rescue(case As %String) As %String(MAXLEN = 32000) [ Language = python ]
{
    import sys
    import json
    from pathlib import Path
    import iris
    module_dir = "/chronos-sam"
    if module_dir not in sys.path:
        sys.path.insert(0, module_dir)
    from rescue_payload import ScenarioLotUnavailable, live_response
    try:
        body = live_response(iris.sql.exec, Path(module_dir) / "crunchco.zip", case)
    except ScenarioLotUnavailable:
        return "null"
    result = json.dumps(body, ensure_ascii=True, separators=(",",":"))
    if len(result) > 32000:
        raise ValueError("Rescue comparison exceeds the response limit")
    return result
}

ClassMethod Resilience() As %String(MAXLEN = 32000) [ Language = python ]
{
    import sys
    from pathlib import Path
    import iris
    if "/chronos-sam" not in sys.path:
        sys.path.insert(0, "/chronos-sam")
    from resilience import response
    return response(iris.sql.exec, Path("/chronos-sam/crunchco.zip"))
}

ClassMethod DispatchStockMatches(rule As %String) As %Boolean [ Language = python ]
{
    import sys
    import iris
    from pathlib import Path
    if rule not in ("strict","inclusive"):
        raise ValueError("Invalid policy")
    if "/chronos-sam" not in sys.path:
        sys.path.insert(0, "/chronos-sam")
    from dispatch_receipt import check_inventory
    return check_inventory(iris.sql.exec, Path("/chronos-sam/crunchco.zip"),
                           Path("/chronos-web/dispatch") / (rule + ".json"), rule)
}
}
