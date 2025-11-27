#!/usr/bin/env python3
"""
Convert token.pickle to token.json for Google API authentication
This script is used by the Node.js authentication system to convert
legacy pickle token files to JSON format.
"""

import pickle
import json
import os
import sys

def convert_pickle_to_json():
    """Convert token.pickle to token.json"""
    pickle_path = '../token.pickle'
    json_path = '../token.json'
    
    try:
        # Check if pickle file exists
        if not os.path.exists(pickle_path):
            print(f"Error: {pickle_path} not found")
            sys.exit(1)
        
        # Load pickle file
        with open(pickle_path, 'rb') as f:
            creds = pickle.load(f)
        
        # Convert credentials to dictionary
        token_data = {
            'access_token': creds.token,
            'refresh_token': creds.refresh_token,
            'token_type': 'Bearer',
            'expiry_date': int(creds.expiry.timestamp() * 1000) if creds.expiry else None
        }
        
        # Write to JSON file
        with open(json_path, 'w') as f:
            json.dump(token_data, f, indent=2)
        
        print(f"Successfully converted {pickle_path} to {json_path}")
        
    except Exception as e:
        print(f"Error converting pickle to JSON: {e}")
        sys.exit(1)

if __name__ == '__main__':
    convert_pickle_to_json() 