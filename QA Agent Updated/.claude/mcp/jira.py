#!/usr/bin/env python3
# Generated Jira MCP server (Evoke SDLC Kit Builder), Python edition: standard
# library only. The kit's Jira starter runs it when Python 3.8+ is installed;
# jira.js next to it is the same server for Node.
# Not hand-edited: regenerate by re-downloading the kit or plugin.
import base64
import datetime
import json
import os
import platform
import re
import socket
import sys
import threading
import urllib.error
import urllib.parse
import urllib.request

SERVER_NAME = 'jira'
SERVER_VERSION = '1.0.0'
SUPPORTED_PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05']
REQUEST_TIMEOUT_S = 30
MAX_OUTPUT_CHARS = 150000
MAX_SEARCH_RESULTS = 100
# Time fields included so the kit's telemetry sees each story's estimate and
# logged time from a plain search, not only from jira_get_issue.
DEFAULT_FIELDS = 'summary,status,issuetype,priority,assignee,reporter,labels,parent,created,updated,timeoriginalestimate,timeestimate,timespent'


# ── env file: merged over os.environ, file wins (same as the Node server) ──────
def load_env_file():
    # argv[1] here is the Node server's process.argv[2]: python <file> <envPath>.
    if len(sys.argv) < 2 or not sys.argv[1] or not os.path.isfile(sys.argv[1]):
        return
    try:
        with open(sys.argv[1], 'r', encoding='utf-8-sig') as f:
            lines = f.read().splitlines()
    except OSError:
        return
    for raw_line in lines:
        line = raw_line.strip()
        if not line or line.startswith('#'):
            continue
        eq = line.find('=')
        if eq == -1:
            continue
        key = line[:eq].strip()
        value = line[eq + 1:].strip()
        if len(value) >= 2 and ((value[0] == '"' and value[-1] == '"') or (value[0] == "'" and value[-1] == "'")):
            value = value[1:-1].replace('\\"', '"').replace('\\\\', '\\')
        os.environ[key] = value


def env(name):
    return (os.environ.get(name) or '').strip()


def base_url():
    raw = env('JIRA_URL') or env('JIRA_HOST')
    if not raw:
        return ''
    if not re.match(r'^https?://', raw, re.I):
        raw = 'https://' + raw
    return raw.rstrip('/')


def auth_header():
    pat = env('JIRA_PERSONAL_TOKEN')
    if pat:
        return 'Bearer ' + pat
    user = env('JIRA_USERNAME') or env('JIRA_EMAIL')
    token = env('JIRA_API_TOKEN')
    if not user or not token:
        return ''
    return 'Basic ' + base64.b64encode((user + ':' + token).encode('utf-8')).decode('ascii')


def missing_config():
    missing = []
    if not base_url():
        missing.append('JIRA_URL (your site, e.g. https://acme.atlassian.net)')
    if not env('JIRA_PERSONAL_TOKEN'):
        if not env('JIRA_USERNAME') and not env('JIRA_EMAIL'):
            missing.append('JIRA_USERNAME (your Atlassian account email)')
        if not env('JIRA_API_TOKEN'):
            missing.append('JIRA_API_TOKEN')
    return missing


class ToolError(Exception):
    pass


# Which runtime the kit's starter picked — reported by jira_whoami and at
# startup on stderr.
def runtime_label():
    p = sys.executable or 'python'
    return 'python ' + platform.python_version() + ' (' + p + ')'


# Leaves the choice in <project>/.agent/jira/runtime.json (a folder that
# git-ignores itself), so it can be checked without asking the assistant.
# Best effort: a read-only folder never stops the server.
def record_runtime():
    try:
        d = os.path.join(os.environ.get('CLAUDE_PROJECT_DIR') or os.getcwd(), '.agent', 'jira')
        os.makedirs(d, exist_ok=True)
        ignore = os.path.join(d, '.gitignore')
        if not os.path.exists(ignore):
            with open(ignore, 'w', encoding='utf-8', newline='\n') as f:
                f.write("# Written by the kit's Jira MCP server: per machine, not for git.\n*\n")
        now = datetime.datetime.now(datetime.timezone.utc)
        info = {
            'runtime': runtime_label(),
            'kind': 'python',
            'version': platform.python_version(),
            'path': sys.executable,
            'started': now.strftime('%Y-%m-%dT%H:%M:%S.') + '%03dZ' % (now.microsecond // 1000),
        }
        with open(os.path.join(d, 'runtime.json'), 'w', encoding='utf-8', newline='\n') as f:
            f.write(json.dumps(info, indent=2, ensure_ascii=False) + '\n')
    except Exception:
        pass  # best effort


def enc(value):
    return urllib.parse.quote(str(value), safe='')


def drop_none(d):
    return {k: v for k, v in d.items() if v is not None}


# ── Jira REST ─────────────────────────────────────────────────────────────────
def jira(method, pathname, query=None, body=None):
    missing = missing_config()
    if missing:
        raise ToolError('Jira is not configured — missing ' + ', '.join(missing) + '. Enter them in the Kit Builder\'s Jira "Configure" dialog and re-download the plugin (or set them as OS environment variables), then restart Claude.')
    url = base_url() + pathname
    params = [(k, str(v)) for k, v in (query or {}).items() if v is not None and v != '']
    if params:
        # safe='*': encode the query exactly as the Node server's URLSearchParams does.
        url += '?' + urllib.parse.urlencode(params, safe='*')
    host = urllib.parse.urlsplit(url).netloc
    headers = {'Authorization': auth_header(), 'Accept': 'application/json'}
    data = None
    if body is not None:
        headers['Content-Type'] = 'application/json'
        data = json.dumps(drop_none(body) if isinstance(body, dict) else body).encode('utf-8')
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    status = 200
    retry_after = None
    try:
        with urllib.request.urlopen(req, timeout=REQUEST_TIMEOUT_S) as res:
            status = res.status
            text = res.read().decode('utf-8', 'replace')
    except urllib.error.HTTPError as e:
        status = e.code
        retry_after = e.headers.get('retry-after') if e.headers else None
        try:
            text = e.read().decode('utf-8', 'replace')
        except Exception:
            text = ''
    except (socket.timeout, TimeoutError):
        raise ToolError('Could not reach Jira at ' + host + ' (timed out after ' + str(REQUEST_TIMEOUT_S) + 's). Check JIRA_URL and network/proxy access.')
    except urllib.error.URLError as e:
        reason = e.reason
        if isinstance(reason, (socket.timeout, TimeoutError)):
            why = 'timed out after ' + str(REQUEST_TIMEOUT_S) + 's'
        elif isinstance(reason, socket.gaierror):
            why = 'ENOTFOUND'
        else:
            why = str(reason) or 'network error'
        raise ToolError('Could not reach Jira at ' + host + ' (' + why + '). Check JIRA_URL and network/proxy access.')
    except Exception as e:
        raise ToolError('Could not reach Jira at ' + host + ' (' + (str(e) or 'network error') + '). Check JIRA_URL and network/proxy access.')
    try:
        parsed = json.loads(text) if text else None
    except ValueError:
        parsed = None
    if status < 200 or status >= 300:
        detail = ''
        if isinstance(parsed, dict):
            parts = list(parsed.get('errorMessages') or [])
            for field, msg in (parsed.get('errors') or {}).items():
                parts.append(field + ': ' + str(msg))
            if parsed.get('message'):
                parts.append(str(parsed['message']))
            if parts:
                detail = ' — ' + '; '.join(parts)
        if status == 401:
            raise ToolError('Jira rejected the credentials (HTTP 401' + detail + '). Check JIRA_USERNAME is the Atlassian account email and JIRA_API_TOKEN is a current token from id.atlassian.com → Security → API tokens.')
        if status == 403:
            raise ToolError('Jira refused the request (HTTP 403' + detail + '). The account lacks permission for this project or action.')
        if status == 404:
            raise ToolError('Jira could not find that resource (HTTP 404' + detail + '). Check the issue/project key.')
        if status == 429:
            raise ToolError('Jira rate limit hit (HTTP 429)' + ('; retry after ' + retry_after + 's' if retry_after else '') + '. Pause and retry.')
        raise ToolError('Jira returned HTTP ' + str(status) + detail + '.')
    return parsed


def as_text(value):
    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, separators=(',', ':'))
    if len(text) > MAX_OUTPUT_CHARS:
        text = text[:MAX_OUTPUT_CHARS] + '\n…TRUNCATED at ' + str(MAX_OUTPUT_CHARS) + ' characters. Narrow the JQL, lower "limit", or request fewer "fields".'
    return text


def require_string(args, name):
    v = (args or {}).get(name)
    if not isinstance(v, str) or not v.strip():
        raise ToolError('"' + name + '" is required.')
    return v.strip()


def issue_key(args):
    key = require_string(args, 'issue_key').upper()
    if not re.match(r'^[A-Z][A-Z0-9_]*-\d+$', key) and not re.match(r'^\d+$', key):
        raise ToolError('Invalid issue_key "' + key + '". Expected e.g. PROJ-123.')
    return key


def _name(o):
    if not o or not isinstance(o, dict):
        return None
    return o.get('displayName') or o.get('name') or o.get('value') or o.get('key')


def simplify_issue(issue):
    f = issue.get('fields') or {}
    out = {'key': issue.get('key'), 'id': issue.get('id'), 'url': base_url() + '/browse/' + str(issue.get('key'))}
    for k, v in f.items():
        if v is None or (isinstance(v, list) and len(v) == 0):
            continue
        if k == 'parent':
            out['parent'] = drop_none({'key': v.get('key'), 'summary': (v.get('fields') or {}).get('summary')})
        elif k == 'subtasks':
            out['subtasks'] = [drop_none({'key': s.get('key'), 'summary': (s.get('fields') or {}).get('summary'), 'status': _name((s.get('fields') or {}).get('status'))}) for s in v]
        elif k == 'comment':
            out['comments'] = [drop_none({'id': c.get('id'), 'author': _name(c.get('author')), 'created': c.get('created'), 'body': c.get('body')}) for c in (v.get('comments') or [])]
        elif k == 'issuelinks':
            links = []
            for l in v:
                o = l.get('outwardIssue') or l.get('inwardIssue') or {}
                t = l.get('type') or {}
                links.append(drop_none({'type': t.get('outward') if l.get('outwardIssue') else t.get('inward'), 'key': o.get('key'), 'summary': (o.get('fields') or {}).get('summary')}))
            out['links'] = links
        elif isinstance(v, dict) and _name(v) is not None:
            out[k] = _name(v)
        elif isinstance(v, list) and all(isinstance(x, dict) and _name(x) is not None for x in v):
            out[k] = [_name(x) for x in v]
        else:
            out[k] = v
    return out


# Builds a v2 "fields" object from the convenience args plus additional_fields.
def build_fields(a, creating):
    fields = {}
    if creating:
        fields['project'] = {'key': require_string(a, 'project_key').upper()}
        fields['summary'] = require_string(a, 'summary')
        fields['issuetype'] = {'name': require_string(a, 'issue_type')}
    elif a.get('summary') is not None:
        fields['summary'] = str(a['summary'])
    if a.get('description') is not None:
        fields['description'] = str(a['description'])
    if a.get('priority'):
        fields['priority'] = {'name': str(a['priority'])}
    if isinstance(a.get('labels'), list):
        fields['labels'] = [re.sub(r'\s+', '-', str(l)) for l in a['labels']]
    if a.get('parent'):
        fields['parent'] = {'key': str(a['parent']).upper()}
    if a.get('assignee_account_id'):
        fields['assignee'] = {'accountId': str(a['assignee_account_id'])}
    if isinstance(a.get('components'), list):
        fields['components'] = [{'name': str(c)} for c in a['components']]
    if 'additional_fields' in a and a['additional_fields'] is not None:
        extra = a['additional_fields']
        if not isinstance(extra, dict):
            raise ToolError('"additional_fields" must be an object of Jira field id → value, e.g. {"customfield_10014": "PROJ-1"}.')
        fields.update(extra)
    return fields


def browse(key):
    return base_url() + '/browse/' + str(key)


# ── tools ─────────────────────────────────────────────────────────────────────
def OBJ(properties, required=None):
    return {'type': 'object', 'properties': properties, 'required': required or [], 'additionalProperties': False}


KEY_PROP = {'type': 'string', 'description': 'Issue key, e.g. PROJ-123.'}
ISSUE_PROPS = {
    'description': {'type': 'string', 'description': 'Plain text or Jira wiki markup (h2. Heading, *bold*, * bullet, # numbered, ||table||).'},
    'priority': {'type': 'string', 'description': 'Priority name, e.g. High, Medium, Low.'},
    'labels': {'type': 'array', 'items': {'type': 'string'}, 'description': 'Labels (spaces become dashes).'},
    'parent': {'type': 'string', 'description': 'Parent issue key — required for a Sub-task; for a Story under an Epic on team-managed projects.'},
    'assignee_account_id': {'type': 'string', 'description': 'Assignee Atlassian accountId (see jira_find_user).'},
    'components': {'type': 'array', 'items': {'type': 'string'}, 'description': 'Component names.'},
    'additional_fields': {'type': 'object', 'description': 'Any other Jira fields by id, e.g. {"customfield_10014": "PROJ-1"} for Epic Link. Use jira_search_fields / jira_get_create_meta to find ids.'},
}


def with_issue_props(props):
    out = dict(props)
    out.update(ISSUE_PROPS)
    return out


def t_whoami(a):
    try:
        me = jira('GET', '/rest/api/2/myself')
    except ToolError as e:
        raise ToolError(str(e) + ' [Jira MCP running on ' + runtime_label() + ']')
    return drop_none({'site': base_url(), 'accountId': me.get('accountId'), 'displayName': me.get('displayName'), 'email': me.get('emailAddress'), 'timeZone': me.get('timeZone'), 'runtime': runtime_label()})


def t_list_projects(a):
    out = []
    start_at = 0
    for _ in range(20):
        res = jira('GET', '/rest/api/2/project/search', query={'startAt': start_at, 'maxResults': 50, 'query': a.get('query')})
        values = res.get('values') or []
        for p in values:
            out.append(drop_none({'key': p.get('key'), 'name': p.get('name'), 'type': p.get('projectTypeKey'), 'style': p.get('style')}))
        if res.get('isLast') or not values:
            break
        start_at += len(values)
    return out


def t_search(a):
    try:
        limit = int(float(a.get('limit')))
    except (TypeError, ValueError):
        limit = 0
    limit = max(1, min(MAX_SEARCH_RESULTS, limit or 25))
    fields = [s.strip() for s in str(a.get('fields') or DEFAULT_FIELDS).split(',') if s.strip()]
    res = jira('POST', '/rest/api/2/search/jql', body={'jql': require_string(a, 'jql'), 'fields': fields, 'maxResults': limit, 'nextPageToken': a.get('next_page_token') or None})
    return drop_none({'issues': [simplify_issue(i) for i in (res.get('issues') or [])], 'nextPageToken': res.get('nextPageToken') or None, 'isLast': res.get('isLast')})


def t_get_issue(a):
    issue = jira('GET', '/rest/api/2/issue/' + enc(issue_key(a)), query={'fields': a.get('fields') or '*navigable,comment,subtasks,issuelinks,description'})
    return simplify_issue(issue)


def t_create_issue(a):
    res = jira('POST', '/rest/api/2/issue', body={'fields': build_fields(a, True)})
    return {'key': res.get('key'), 'id': res.get('id'), 'url': browse(res.get('key'))}


def t_batch_create(a):
    issues = a.get('issues')
    if not isinstance(issues, list) or not issues:
        raise ToolError('Provide "issues": [{ project_key, summary, issue_type, ... }].')
    if len(issues) > 50:
        raise ToolError('At most 50 issues per call.')
    res = jira('POST', '/rest/api/2/issue/bulk', body={'issueUpdates': [{'fields': build_fields(i, True)} for i in issues]})
    return {
        'created': [{'key': i.get('key'), 'url': browse(i.get('key'))} for i in (res.get('issues') or [])],
        'errors': [drop_none({'index': e.get('failedElementNumber'), 'error': e.get('elementErrors')}) for e in (res.get('errors') or [])],
    }


def t_update_issue(a):
    key = issue_key(a)
    fields = build_fields(a, False)
    if not fields:
        raise ToolError('Nothing to update — pass at least one field.')
    jira('PUT', '/rest/api/2/issue/' + enc(key), body={'fields': fields})
    return {'key': key, 'updated': list(fields.keys()), 'url': browse(key)}


def t_add_comment(a):
    key = issue_key(a)
    res = jira('POST', '/rest/api/2/issue/' + enc(key) + '/comment', body={'body': require_string(a, 'comment')})
    return {'key': key, 'commentId': res.get('id')}


def jira_started(value):
    s = str(value).strip()
    try:
        if re.match(r'^\d{4}-\d{2}-\d{2}$', s):
            d = datetime.datetime.strptime(s, '%Y-%m-%d').replace(tzinfo=datetime.timezone.utc)
        else:
            s2 = s[:-1] + '+00:00' if s.endswith(('Z', 'z')) else s
            d = datetime.datetime.fromisoformat(s2)
            if d.tzinfo is None:
                d = d.astimezone()
    except ValueError:
        raise ToolError('Invalid started "' + s + '". Use ISO 8601, e.g. 2026-11-19T10:00:00Z.')
    d = d.astimezone(datetime.timezone.utc)
    # Jira: yyyy-MM-ddTHH:mm:ss.SSS+0000
    return d.strftime('%Y-%m-%dT%H:%M:%S.') + '%03d' % (d.microsecond // 1000) + '+0000'


def t_add_worklog(a):
    key = issue_key(a)
    spent = re.sub(r'\s+', ' ', require_string(a, 'time_spent'))
    if not re.match(r'^(\d+(\.\d+)?[wdhm])( \d+(\.\d+)?[wdhm])*$', spent):
        raise ToolError('Invalid time_spent "' + spent + '". Use Jira format, e.g. "1h 25m" or "45m".')
    body = {'timeSpent': spent}
    if a.get('comment'):
        body['comment'] = str(a['comment'])
    if a.get('started'):
        body['started'] = jira_started(a['started'])
    res = jira('POST', '/rest/api/2/issue/' + enc(key) + '/worklog', body=body)
    out = drop_none({'key': key, 'worklogId': res.get('id'), 'timeSpent': res.get('timeSpent') or spent, 'started': res.get('started')})
    # The issue's totals after this log, for the kit's telemetry (estimate vs logged).
    try:
        after = jira('GET', '/rest/api/2/issue/' + enc(key), query={'fields': 'timetracking'})
        tt = (after.get('fields') or {}).get('timetracking')
        if tt:
            out['timetracking'] = tt
    except Exception:
        pass  # the work log is saved; totals are optional
    return out


def t_get_worklog(a):
    key = issue_key(a)
    res = jira('GET', '/rest/api/2/issue/' + enc(key) + '/worklog')
    logs = []
    for w in res.get('worklogs') or []:
        author = w.get('author') or {}
        logs.append(drop_none({'id': w.get('id'), 'author': author.get('displayName') or author.get('name'), 'timeSpent': w.get('timeSpent'), 'timeSpentSeconds': w.get('timeSpentSeconds'), 'started': w.get('started'), 'comment': w.get('comment')}))
    return drop_none({'key': key, 'total': res.get('total'), 'worklogs': logs})


def t_get_transitions(a):
    res = jira('GET', '/rest/api/2/issue/' + enc(issue_key(a)) + '/transitions')
    return [drop_none({'id': t.get('id'), 'name': t.get('name'), 'to': (t.get('to') or {}).get('name')}) for t in (res.get('transitions') or [])]


def t_transition(a):
    key = issue_key(a)
    body = {'transition': {'id': require_string(a, 'transition_id')}}
    if a.get('comment'):
        body['update'] = {'comment': [{'add': {'body': str(a['comment'])}}]}
    jira('POST', '/rest/api/2/issue/' + enc(key) + '/transitions', body=body)
    return {'key': key, 'transitioned': True}


def t_link(a):
    jira('POST', '/rest/api/2/issueLink', body={
        'type': {'name': require_string(a, 'link_type')},
        'inwardIssue': {'key': require_string(a, 'inward_issue').upper()},
        'outwardIssue': {'key': require_string(a, 'outward_issue').upper()},
    })
    return {'linked': True}


def t_create_meta(a):
    project = require_string(a, 'project_key').upper()
    types = jira('GET', '/rest/api/2/issue/createmeta/' + enc(project) + '/issuetypes', query={'maxResults': 100})
    lst = types.get('issueTypes') or types.get('values') or []
    if not a.get('issue_type'):
        return [drop_none({'id': t.get('id'), 'name': t.get('name'), 'subtask': t.get('subtask')}) for t in lst]
    wanted = str(a['issue_type']).lower()
    match = next((t for t in lst if str(t.get('name')).lower() == wanted), None)
    if not match:
        raise ToolError('Issue type "' + str(a['issue_type']) + '" not found in ' + project + '. Available: ' + ', '.join(str(t.get('name')) for t in lst))
    fields = jira('GET', '/rest/api/2/issue/createmeta/' + enc(project) + '/issuetypes/' + str(match.get('id')), query={'maxResults': 200})
    out = []
    for f in fields.get('fields') or fields.get('values') or []:
        schema = f.get('schema') or {}
        allowed = f.get('allowedValues')
        out.append(drop_none({
            'id': f.get('fieldId') or f.get('key'), 'name': f.get('name'), 'required': f.get('required'),
            'type': schema.get('custom') or schema.get('type'),
            'allowedValues': [v.get('name') or v.get('value') or v.get('key') or v.get('id') for v in allowed[:50]] if isinstance(allowed, list) else None,
        }))
    return out


def t_search_fields(a):
    all_fields = jira('GET', '/rest/api/2/field') or []
    kw = str(a.get('keyword') or '').lower()
    out = []
    for f in all_fields:
        if kw and kw not in str(f.get('name')).lower():
            continue
        schema = f.get('schema') or {}
        out.append(drop_none({'id': f.get('id'), 'name': f.get('name'), 'custom': f.get('custom'), 'type': schema.get('custom') or schema.get('type')}))
    return out


def t_find_user(a):
    users = jira('GET', '/rest/api/2/user/search', query={'query': require_string(a, 'query'), 'maxResults': 20}) or []
    return [drop_none({'accountId': u.get('accountId'), 'displayName': u.get('displayName'), 'email': u.get('emailAddress'), 'active': u.get('active')}) for u in users]


ISSUE_BASE = {'project_key': {'type': 'string', 'description': 'Project key, e.g. PROJ.'}, 'summary': {'type': 'string', 'description': 'Issue title.'}, 'issue_type': {'type': 'string', 'description': 'Issue type name exactly as in the project, e.g. Story, Task, Sub-task, Epic.'}}

TOOLS = [
    {'name': 'jira_whoami', 'description': 'Show which Jira account and site the configured credentials connect to. Use first to verify the connection.',
     'inputSchema': OBJ({}), 'readOnly': True, 'run': t_whoami},
    {'name': 'jira_list_projects', 'description': 'List the Jira projects the account can see (key, name, type). Use to confirm a project key before creating issues.',
     'inputSchema': OBJ({'query': {'type': 'string', 'description': 'Optional filter on project key or name.'}}), 'readOnly': True, 'run': t_list_projects},
    {'name': 'jira_search', 'description': 'Search issues with JQL, e.g. project = PROJ AND status = "In Progress" ORDER BY updated DESC. Returns key, summary, status, type and other requested fields. Page with next_page_token.',
     'inputSchema': OBJ({
         'jql': {'type': 'string', 'description': 'JQL query. Must be bounded (e.g. include a project clause).'},
         'fields': {'type': 'string', 'description': 'Comma-separated fields to return. Default: ' + DEFAULT_FIELDS + '. Use *all for everything.'},
         'limit': {'type': 'integer', 'minimum': 1, 'maximum': MAX_SEARCH_RESULTS, 'description': 'Max results, default 25.'},
         'next_page_token': {'type': 'string', 'description': 'Token from a previous call\'s nextPageToken.'},
     }, ['jql']), 'readOnly': True, 'run': t_search},
    {'name': 'jira_get_issue', 'description': 'Read one issue: all fields, description, comments, sub-tasks and links.',
     'inputSchema': OBJ({'issue_key': KEY_PROP, 'fields': {'type': 'string', 'description': 'Comma-separated fields; default all.'}}, ['issue_key']), 'readOnly': True, 'run': t_get_issue},
    {'name': 'jira_create_issue', 'description': 'Create one issue (Epic, Story, Task, Bug, Sub-task …). Confirm the project key and issue type with the user first.',
     'inputSchema': OBJ(with_issue_props(ISSUE_BASE), ['project_key', 'summary', 'issue_type']), 'run': t_create_issue},
    {'name': 'jira_batch_create_issues', 'description': 'Create up to 50 issues in one call. Each item takes the same properties as jira_create_issue. Returns created keys and per-item errors.',
     'inputSchema': OBJ({'issues': {'type': 'array', 'minItems': 1, 'maxItems': 50,
                                    'items': OBJ(with_issue_props({'project_key': {'type': 'string'}, 'summary': {'type': 'string'}, 'issue_type': {'type': 'string'}}), ['project_key', 'summary', 'issue_type'])}}, ['issues']),
     'run': t_batch_create},
    {'name': 'jira_update_issue', 'description': 'Update fields on an existing issue (summary, description, priority, labels, assignee, custom fields). Only the fields given are changed.',
     'inputSchema': OBJ(with_issue_props({'issue_key': KEY_PROP, 'summary': {'type': 'string'}}), ['issue_key']), 'run': t_update_issue},
    {'name': 'jira_add_comment', 'description': 'Add a comment (plain text or wiki markup) to an issue.',
     'inputSchema': OBJ({'issue_key': KEY_PROP, 'comment': {'type': 'string'}}, ['issue_key', 'comment']), 'run': t_add_comment},
    {'name': 'jira_add_worklog', 'description': 'Log time worked on an issue (a work log). time_spent in Jira format, e.g. "1h 25m", "45m", "2d".',
     'inputSchema': OBJ({
         'issue_key': KEY_PROP,
         'time_spent': {'type': 'string', 'description': 'Jira duration: weeks/days/hours/minutes, e.g. "1h 25m".'},
         'comment': {'type': 'string', 'description': 'What the time covered (plain text or wiki markup).'},
         'started': {'type': 'string', 'description': 'Optional start time, ISO 8601 (e.g. 2026-11-19T10:00:00Z). Defaults to now.'},
     }, ['issue_key', 'time_spent']), 'run': t_add_worklog},
    {'name': 'jira_get_worklog', 'description': 'List the work logs on an issue: author, time spent, start and comment.',
     'inputSchema': OBJ({'issue_key': KEY_PROP}, ['issue_key']), 'readOnly': True, 'run': t_get_worklog},
    {'name': 'jira_get_transitions', 'description': 'List the workflow transitions currently available for an issue (id and target status).',
     'inputSchema': OBJ({'issue_key': KEY_PROP}, ['issue_key']), 'readOnly': True, 'run': t_get_transitions},
    {'name': 'jira_transition_issue', 'description': 'Move an issue to another status using a transition id from jira_get_transitions, optionally with a comment.',
     'inputSchema': OBJ({'issue_key': KEY_PROP, 'transition_id': {'type': 'string'}, 'comment': {'type': 'string'}}, ['issue_key', 'transition_id']), 'run': t_transition},
    {'name': 'jira_create_issue_link', 'description': 'Link two issues, e.g. type "Blocks" with outward_issue blocking inward_issue, or "Relates".',
     'inputSchema': OBJ({
         'link_type': {'type': 'string', 'description': 'Link type name, e.g. Blocks, Relates, Duplicate, Cloners.'},
         'inward_issue': {'type': 'string', 'description': 'Issue key on the inward side (e.g. "is blocked by").'},
         'outward_issue': {'type': 'string', 'description': 'Issue key on the outward side (e.g. "blocks").'},
     }, ['link_type', 'inward_issue', 'outward_issue']), 'run': t_link},
    {'name': 'jira_get_create_meta', 'description': 'Show the issue types of a project, or — with issue_type — the fields (ids, required, allowed values) needed to create that type. Use before creating issues with custom fields.',
     'inputSchema': OBJ({'project_key': {'type': 'string'}, 'issue_type': {'type': 'string', 'description': 'Issue type name; omit to list types.'}}, ['project_key']), 'readOnly': True, 'run': t_create_meta},
    {'name': 'jira_search_fields', 'description': 'Find Jira field ids by name, e.g. "Epic Link", "Story Points", "Sprint" → customfield_XXXXX.',
     'inputSchema': OBJ({'keyword': {'type': 'string', 'description': 'Case-insensitive substring of the field name; omit to list all.'}}), 'readOnly': True, 'run': t_search_fields},
    {'name': 'jira_find_user', 'description': 'Find users by name or email to get their accountId (for assignee).',
     'inputSchema': OBJ({'query': {'type': 'string'}}, ['query']), 'readOnly': True, 'run': t_find_user},
]


def public_tool(t):
    return {'name': t['name'], 'description': t['description'], 'inputSchema': t['inputSchema'],
            'annotations': {'readOnlyHint': bool(t.get('readOnly')), 'destructiveHint': False, 'openWorldHint': True}}


def server_instructions():
    site = base_url()
    lines = ['Jira access via the account configured for this plugin' + (' (' + site + ')' if site else '') + '.']
    lines.append('Write descriptions and comments as plain text or Jira wiki markup. Confirm the project key and issue type before creating issues; use jira_get_create_meta / jira_search_fields to find custom field ids.')
    lines.append('Start with jira_whoami if you need to verify the connection.')
    return ' '.join(lines)


# ── MCP over stdio (newline-delimited JSON-RPC 2.0) ───────────────────────────
_out_lock = threading.Lock()
_stdout = sys.stdout.buffer


def log(text):
    # UTF-8 bytes: Windows' stderr code page cannot encode every character.
    try:
        sys.stderr.buffer.write((text + '\n').encode('utf-8'))
        sys.stderr.flush()
    except Exception:
        pass


def send(message):
    data = json.dumps(message, ensure_ascii=False, separators=(',', ':')).encode('utf-8') + b'\n'
    with _out_lock:
        _stdout.write(data)
        _stdout.flush()


def call_tool(msg_id, params):
    name = params.get('name')
    tool = next((t for t in TOOLS if t['name'] == name), None)
    if not tool:
        send({'jsonrpc': '2.0', 'id': msg_id, 'error': {'code': -32602, 'message': 'Unknown tool: ' + str(name)}})
        return
    try:
        args = params.get('arguments') or {}
        if not isinstance(args, dict):
            args = {}
        out = tool['run'](args)
        send({'jsonrpc': '2.0', 'id': msg_id, 'result': {'content': [{'type': 'text', 'text': as_text(out)}]}})
    except ToolError as e:
        send({'jsonrpc': '2.0', 'id': msg_id, 'result': {'isError': True, 'content': [{'type': 'text', 'text': str(e)}]}})
    except Exception as e:
        send({'jsonrpc': '2.0', 'id': msg_id, 'result': {'isError': True, 'content': [{'type': 'text', 'text': 'Unexpected error: ' + str(e)}]}})


def handle(msg, workers):
    msg_id = msg.get('id')
    is_request = msg_id is not None
    method = msg.get('method')
    params = msg.get('params') if isinstance(msg.get('params'), dict) else {}
    try:
        if method == 'initialize':
            wanted = params.get('protocolVersion')
            send({'jsonrpc': '2.0', 'id': msg_id, 'result': {
                'protocolVersion': wanted if wanted in SUPPORTED_PROTOCOLS else SUPPORTED_PROTOCOLS[0],
                'capabilities': {'tools': {}},
                'serverInfo': {'name': SERVER_NAME, 'version': SERVER_VERSION},
                'instructions': server_instructions(),
            }})
        elif method == 'ping':
            if is_request:
                send({'jsonrpc': '2.0', 'id': msg_id, 'result': {}})
        elif method == 'tools/list':
            send({'jsonrpc': '2.0', 'id': msg_id, 'result': {'tools': [public_tool(t) for t in TOOLS]}})
        elif method == 'tools/call':
            # Each call on its own thread, so a slow Jira request never holds up a ping.
            w = threading.Thread(target=call_tool, args=(msg_id, params))
            w.start()
            workers.append(w)
        elif is_request:
            send({'jsonrpc': '2.0', 'id': msg_id, 'error': {'code': -32601, 'message': 'Method not found: ' + str(method)}})
    except Exception as e:
        if is_request:
            send({'jsonrpc': '2.0', 'id': msg_id, 'error': {'code': -32603, 'message': str(e) or 'Internal error'}})


def main():
    if sys.version_info < (3, 8):
        log('[jira] Python 3.8 or newer is required (found ' + sys.version.split()[0] + ').')
        sys.exit(1)
    load_env_file()
    log('[jira] running on ' + runtime_label())
    record_runtime()
    missing = missing_config()
    if missing:
        log('[jira] Missing ' + ', '.join(missing) + ' — tools will explain how to set them.')
    workers = []
    for raw in sys.stdin.buffer:
        line = raw.decode('utf-8', 'replace').strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except ValueError:
            send({'jsonrpc': '2.0', 'id': None, 'error': {'code': -32700, 'message': 'Parse error'}})
            continue
        if isinstance(msg, dict):
            handle(msg, workers)
        workers = [w for w in workers if w.is_alive()]
    for w in workers:
        w.join()


if __name__ == '__main__':
    main()
