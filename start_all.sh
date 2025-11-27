#!/bin/bash

# Activate the virtual environment
source /home/deploy/venv/bin/activate

# Start index.js
node index.js > index.log 2>&1 &

# Start scraper.py
python3 google/convert_pickle_token.py > pickle.log 2>&1 &

# Start email_processor.py
python3 google/email_processor.py > email_processor.log 2>&1 &

wait
