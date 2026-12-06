"""Read-only GCP inventory. Never prints environment values or secret versions."""
import argparse
import datetime
import json
import subprocess
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument('--project', required=True)
parser.add_argument('--region', default='asia-northeast1')
parser.add_argument('--output')
args = parser.parse_args()

def gcloud(*command):
    result = subprocess.run(['gcloud', *command, f'--project={args.project}', '--quiet', '--format=json'], capture_output=True, text=True)
    if result.returncode:
        return {'available': False, 'status': 'not_found_or_not_accessible'}
    return json.loads(result.stdout or 'null')

services = gcloud('run', 'services', 'list', f'--region={args.region}')
instances = gcloud('sql', 'instances', 'list')
secrets = gcloud('secrets', 'list')
inventory = {
    'checkedAt': datetime.datetime.now(datetime.timezone.utc).isoformat(),
    'project': args.project,
    'region': args.region,
    'cloudRun': [{'name': item.get('metadata', {}).get('name'), 'url': item.get('status', {}).get('url'), 'revision': item.get('status', {}).get('latestReadyRevisionName')} for item in services] if isinstance(services, list) else services,
    'cloudSql': [{'name': item.get('name'), 'databaseVersion': item.get('databaseVersion'), 'region': item.get('region'), 'state': item.get('state')} for item in instances] if isinstance(instances, list) else instances,
    'secretNames': [item['name'].split('/')[-1] for item in secrets] if isinstance(secrets, list) else secrets,
    'mutations': False,
}
text = json.dumps(inventory, ensure_ascii=False, indent=2) + '\n'
if args.output:
    path = Path(args.output)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)
else:
    print(text)
