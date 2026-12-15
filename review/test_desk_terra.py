from pathlib import Path
import json
import sys
import unittest
from unittest.mock import patch

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'sam'))
import desk_bridge as bridge
import desk_provider as provider

class ScopeBoundary(unittest.TestCase):
    def setUp(self):
        self.catalog=json.loads((ROOT/'web/desk-language.json').read_text('utf8'))
        self.config=json.loads((ROOT/'openai-config.example.json').read_text('utf8'))
        self.options=['unchanged','changed','uncertain']
        self.valid={'context':'rescue','scope':['NO','LESS','THAN','POSITIVE','URGENT','ORDER','IS','REPLACE','BREAK','QUESTION','COVER','ALL','URGENT','ORDER']}
    def test_only_ordered_concepts(self):
        p=self.valid
        self.assertEqual(bridge.candidates(p,self.catalog),self.options)
        for bad in [dict(p,text='extra'),dict(p,context='stock'),dict(p,scope=['URGENT','COVER','private']),dict(p,scope=['URGENT','COVER',25]),dict(p,scope=p['scope']*4),dict(p,scope=['URGENT','LIST'])]:
            self.assertEqual(bridge.candidates(bad,self.catalog),[])
        with patch.object(bridge,'load_catalog',lambda:self.catalog):
            self.assertIsNone(provider.validated_projection(p,['unchanged']))
            self.assertEqual(provider.validated_projection(p,self.options),p)
    def test_strict_scope(self):
        body=provider.request_body(self.config,self.valid,self.options)
        self.assertEqual(json.loads(body['input']),self.valid)
        self.assertEqual(body['tools'],[])
        self.assertFalse(body['store'])
        self.assertTrue(body['text']['format']['strict'])
        schema=body['text']['format']['schema']
        self.assertFalse(schema['additionalProperties'])
        self.assertEqual(schema['properties']['choice']['enum'],sorted(self.options))
        self.assertEqual(body['model'],'gpt-6.1-terra')
        self.assertFalse(self.config['enabled'])
        self.assertEqual(body['reasoning']['effort'],'none')
    def test_wrong_provider_and_invalid_responses(self):
        with patch.object(provider,'load_config',return_value=dict(self.config,enabled=True,model='gpt-6-luna')),patch.object(bridge,'load_catalog',lambda:self.catalog),patch.object(provider,'bounded_file') as key:
            self.assertIsNone(provider.choose(self.valid,self.options))
            key.assert_not_called()
        for value in [False,{'choice':'unchanged'},'25/25','__abstain__',None]:
            self.assertIsNone(bridge.resolve(json.dumps(self.valid),selector=lambda *a:value,catalog=self.catalog))
