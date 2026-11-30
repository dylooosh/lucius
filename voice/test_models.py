import unittest
from lucius_models import piper_model_path

class ModelTest(unittest.TestCase):
    def test_default_and_explicit_models_resolve_to_their_installed_files(self):
        self.assertEqual(piper_model_path('/synthetic'),'/synthetic/.piper-voices/en_US-norman-medium.onnx')
        self.assertEqual(piper_model_path('/synthetic','en_US-joe-medium'),'/synthetic/.piper-voices/en_US-joe-medium.onnx')
        for value in ('../../unapproved','en_US-john-medium',None):
            with self.assertRaisesRegex(ValueError,'unsupported_piper_voice'):
                piper_model_path('/synthetic',value)

if __name__=='__main__':unittest.main()
