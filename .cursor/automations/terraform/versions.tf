terraform {
  required_version = ">= 1.5.0"

  required_providers {
    cursor = {
      source  = "cursor/cursor"
      version = "0.8.0"
    }
  }
}

provider "cursor" {
  # Token comes from CURSOR_TOKEN. Do not put the key in this file.
}
