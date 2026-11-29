"""Graph runtime for the role agents.

The spec calls for LangGraph with human-approval interrupts. If `langgraph` is
installed we use it. If it is not, this module provides a small shim with the
same surface for the subset we use (`StateGraph`, `add_node`, `add_edge`,
`add_conditional_edges`, `set_entry_point`, `compile().invoke()`, `END`), so the
agents are written once and run either way.

The interrupt semantics are not simulated: in FinCrew the interrupt *is* the
approvals inbox. An agent node calls a typed tool, the tool opens a task, and
the graph ends. A human decides later in the gateway. That keeps the pause
durable across process restarts, which an in-memory interrupt would not be.
"""

from __future__ import annotations

from typing import Any, Callable, Dict, List, Optional, Tuple

END = "__end__"

try:  # pragma: no cover - depends on the environment
    from langgraph.graph import END as _LG_END  # type: ignore
    from langgraph.graph import StateGraph as _LangGraphStateGraph  # type: ignore

    LANGGRAPH_AVAILABLE = True
    END = _LG_END
except Exception:  # pragma: no cover
    _LangGraphStateGraph = None  # type: ignore
    LANGGRAPH_AVAILABLE = False


State = Dict[str, Any]
NodeFn = Callable[[State], State]


class _CompiledShim:
    def __init__(
        self,
        nodes: Dict[str, NodeFn],
        edges: Dict[str, str],
        conditional: Dict[str, Tuple[Callable[[State], str], Dict[str, str]]],
        entry: str,
    ) -> None:
        self._nodes = nodes
        self._edges = edges
        self._conditional = conditional
        self._entry = entry

    def invoke(self, state: State) -> State:
        current = self._entry
        visited: List[str] = []
        # A finance agent graph is small; the cap only guards against a cycle
        # introduced by a bad conditional edge.
        while current != END and len(visited) < 64:
            if current not in self._nodes:
                raise KeyError(f"unknown node {current!r}")
            visited.append(current)
            update = self._nodes[current](state) or {}
            state = {**state, **update}
            if current in self._conditional:
                router, mapping = self._conditional[current]
                key = router(state)
                current = mapping.get(key, END)
            else:
                current = self._edges.get(current, END)
        state["_path"] = visited
        return state


class StateGraphShim:
    """LangGraph-compatible builder for the subset of the API we rely on."""

    def __init__(self, _state_type: Any = dict) -> None:
        self._nodes: Dict[str, NodeFn] = {}
        self._edges: Dict[str, str] = {}
        self._conditional: Dict[str, Tuple[Callable[[State], str], Dict[str, str]]] = {}
        self._entry: Optional[str] = None

    def add_node(self, name: str, fn: NodeFn) -> None:
        self._nodes[name] = fn

    def add_edge(self, start: str, end: str) -> None:
        self._edges[start] = end

    def add_conditional_edges(
        self, start: str, router: Callable[[State], str], mapping: Dict[str, str]
    ) -> None:
        self._conditional[start] = (router, mapping)

    def set_entry_point(self, name: str) -> None:
        self._entry = name

    def compile(self) -> _CompiledShim:
        if self._entry is None:
            raise ValueError("no entry point set")
        return _CompiledShim(self._nodes, self._edges, self._conditional, self._entry)


def new_graph() -> Any:
    """A StateGraph: LangGraph's when available, otherwise the shim."""
    if LANGGRAPH_AVAILABLE and _LangGraphStateGraph is not None:
        return _LangGraphStateGraph(dict)
    return StateGraphShim(dict)


def runtime_name() -> str:
    return "langgraph" if LANGGRAPH_AVAILABLE else "builtin-shim"
